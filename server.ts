import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearAllFarmData,
  db,
  getActiveIncubatorEggs,
  getFarmStateSnapshot,
  INCUBATOR_MAX_CAPACITY,
  initDatabase,
  seedDemoFarmData,
} from './src/server/db.ts';

initDatabase();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

function toInt(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function toMoney(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : fallback;
}

function isValidDateStr(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

app.get('/api/farm-state', (_req, res) => {
  try {
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Error reading farm state:', err);
    res.status(500).json({ error: 'Failed to load farm data' });
  }
});

// Incubator Batch Routes
app.post('/api/batches', (req, res) => {
  try {
    const body = req.body ?? {};
    const eggsSet = toInt(body.eggsSet, 0);
    const species = ['chicken', 'duck', 'other'].includes(body.species) ? body.species : 'chicken';
    const defaultDays = species === 'duck' ? 28 : 21;
    const incubationDays = Math.max(10, Math.min(45, toInt(body.incubationDays, defaultDays)));
    const sourceType = body.sourceType === 'own_flock' ? 'own_flock' : 'purchased';
    const sourceFlockId = body.sourceFlockId ? toInt(body.sourceFlockId) : null;
    const setDate = isValidDateStr(body.setDate) ? body.setDate : new Date().toISOString().slice(0, 10);
    const batchCode =
      typeof body.batchCode === 'string' && body.batchCode.trim().length > 0
        ? body.batchCode.trim().slice(0, 40)
        : `BATCH-${Date.now().toString().slice(-4)}`;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

    if (eggsSet <= 0) {
      return res.status(400).json({ error: 'Eggs set must be greater than 0.' });
    }

    const activeEggs = getActiveIncubatorEggs();
    if (activeEggs + eggsSet > INCUBATOR_MAX_CAPACITY) {
      return res.status(400).json({
        error: `Incubator capacity exceeded. Only ${Math.max(0, INCUBATOR_MAX_CAPACITY - activeEggs)} of ${INCUBATOR_MAX_CAPACITY} slots are available.`,
      });
    }

    db.prepare(
      `INSERT INTO incubator_batches
        (batch_code, species, incubation_days, source_type, source_flock_id, eggs_set, set_date, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'incubating', ?)`
    ).run(batchCode, species, incubationDays, sourceType, sourceFlockId, eggsSet, setDate, notes);

    res.status(201).json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to create incubator batch:', err);
    res.status(500).json({ error: 'Failed to create incubator batch' });
  }
});

app.patch('/api/batches/:id', (req, res) => {
  try {
    const id = toInt(req.params.id, 0);
    const existing = db.prepare(`SELECT * FROM incubator_batches WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'Incubator batch not found' });
    }

    const body = req.body ?? {};
    const eggsSet = Number(existing.eggs_set);
    const candlingDay7Infertile = Math.max(
      0,
      Math.min(eggsSet, toInt(body.candlingDay7Infertile, Number(existing.candling_day7_infertile)))
    );
    const candlingLockdownDead = Math.max(
      0,
      Math.min(eggsSet - candlingDay7Infertile, toInt(body.candlingLockdownDead, Number(existing.candling_lockdown_dead)))
    );
    const hatchedChicks = Math.max(
      0,
      Math.min(eggsSet, toInt(body.hatchedChicks, Number(existing.hatched_chicks)))
    );
    const chicksForFlock = Math.max(
      0,
      Math.min(hatchedChicks, toInt(body.chicksForFlock, Number(existing.chicks_for_flock)))
    );
    const chicksForSale = Math.max(
      0,
      Math.min(hatchedChicks - chicksForFlock, toInt(body.chicksForSale, hatchedChicks - chicksForFlock))
    );
    const status = ['incubating', 'hatched', 'cancelled'].includes(body.status)
      ? body.status
      : String(existing.status);
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : String(existing.notes ?? '');

    if (String(existing.status) !== 'incubating' && status === 'incubating') {
      const activeEggs = getActiveIncubatorEggs();
      if (activeEggs + eggsSet > INCUBATOR_MAX_CAPACITY) {
        return res.status(400).json({
          error: `Incubator capacity exceeded. Only ${Math.max(0, INCUBATOR_MAX_CAPACITY - activeEggs)} of ${INCUBATOR_MAX_CAPACITY} slots are available.`,
        });
      }
    }

    const createFlockName =
      typeof body.createFlockName === 'string' ? body.createFlockName.trim().slice(0, 80) : '';

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE incubator_batches
         SET candling_day7_infertile = ?,
             candling_lockdown_dead = ?,
             hatched_chicks = ?,
             chicks_for_flock = ?,
             chicks_for_sale = ?,
             status = ?,
             notes = ?
         WHERE id = ?`
      ).run(
        candlingDay7Infertile,
        candlingLockdownDead,
        hatchedChicks,
        chicksForFlock,
        chicksForSale,
        status,
        notes,
        id
      );

      if (createFlockName && chicksForFlock > 0 && status === 'hatched') {
        const alreadyCreated = db
          .prepare(`SELECT id FROM flocks WHERE origin_batch_id = ?`)
          .get(id) as { id: number } | undefined;

        if (!alreadyCreated) {
          const species = ['chicken', 'duck', 'sonali', 'other'].includes(String(existing.species))
            ? String(existing.species)
            : 'chicken';
          const today = new Date().toISOString().slice(0, 10);
          db.prepare(
            `INSERT INTO flocks
              (name, species, breed_label, stage, female_count, male_count, mortality_count, acquisition_type, origin_batch_id, start_date, vaccine_notes, status)
             VALUES (?, ?, ?, 'brooder', ?, 0, 0, 'hatched', ?, ?, '', 'active')`
          ).run(
            createFlockName,
            species,
            species === 'duck' ? 'হাঁস / Duck' : 'দেশি / Chicken',
            chicksForFlock,
            id,
            today
          );
        }
      }
    });

    tx();
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to update incubator batch:', err);
    res.status(500).json({ error: 'Failed to update incubator batch' });
  }
});

app.delete('/api/batches/:id', (req, res) => {
  try {
    const id = toInt(req.params.id, 0);
    db.prepare(`DELETE FROM incubator_batches WHERE id = ?`).run(id);
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to delete batch:', err);
    res.status(500).json({ error: 'Failed to delete batch' });
  }
});

// Flock Routes (Multi-Species: Chicken, Duck, Sonali, Custom)
app.post('/api/flocks', (req, res) => {
  try {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    if (!name) {
      return res.status(400).json({ error: 'Flock name is required.' });
    }
    const species = ['chicken', 'duck', 'sonali', 'other'].includes(body.species) ? body.species : 'chicken';
    const breedLabel = typeof body.breedLabel === 'string' ? body.breedLabel.trim().slice(0, 60) : '';
    const stage = ['brooder', 'grower', 'mother_flock'].includes(body.stage) ? body.stage : 'brooder';
    const femaleCount = Math.max(0, toInt(body.femaleCount, 0));
    const maleCount = Math.max(0, toInt(body.maleCount, 0));
    if (femaleCount + maleCount <= 0) {
      return res.status(400).json({ error: 'At least 1 bird is required in the flock.' });
    }
    const acquisitionType = body.acquisitionType === 'purchased' ? 'purchased' : 'hatched';
    const originBatchId = body.originBatchId ? toInt(body.originBatchId) : null;
    const startDate = isValidDateStr(body.startDate) ? body.startDate : new Date().toISOString().slice(0, 10);
    const vaccineNotes = typeof body.vaccineNotes === 'string' ? body.vaccineNotes.trim().slice(0, 400) : '';

    db.prepare(
      `INSERT INTO flocks
        (name, species, breed_label, stage, female_count, male_count, mortality_count, acquisition_type, origin_batch_id, start_date, vaccine_notes, status)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'active')`
    ).run(
      name,
      species,
      breedLabel,
      stage,
      femaleCount,
      maleCount,
      acquisitionType,
      originBatchId,
      startDate,
      vaccineNotes
    );

    res.status(201).json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to create flock:', err);
    res.status(500).json({ error: 'Failed to create flock' });
  }
});

app.patch('/api/flocks/:id', (req, res) => {
  try {
    const id = toInt(req.params.id, 0);
    const existing = db.prepare(`SELECT * FROM flocks WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'Flock not found' });
    }

    const body = req.body ?? {};
    const name =
      typeof body.name === 'string' && body.name.trim().length > 0
        ? body.name.trim().slice(0, 80)
        : String(existing.name);
    const stage = ['brooder', 'grower', 'mother_flock'].includes(body.stage)
      ? body.stage
      : String(existing.stage);
    const status = ['active', 'sold_out'].includes(body.status) ? body.status : String(existing.status);
    const vaccineNotes =
      typeof body.vaccineNotes === 'string' ? body.vaccineNotes.trim().slice(0, 400) : String(existing.vaccine_notes ?? '');

    let femaleCount = Math.max(0, toInt(body.femaleCount, Number(existing.female_count)));
    let maleCount = Math.max(0, toInt(body.maleCount, Number(existing.male_count)));
    let mortalityCount = Math.max(0, toInt(body.mortalityCount, Number(existing.mortality_count)));

    // Optional mortality delta helper (safely decrements live birds)
    const addMortalityFemale = Math.max(0, toInt(body.addMortalityFemale, 0));
    const addMortalityMale = Math.max(0, toInt(body.addMortalityMale, 0));
    if (addMortalityFemale > 0 || addMortalityMale > 0) {
      const lostF = Math.min(femaleCount, addMortalityFemale);
      const lostM = Math.min(maleCount, addMortalityMale);
      femaleCount -= lostF;
      maleCount -= lostM;
      mortalityCount += lostF + lostM;
    }

    db.prepare(
      `UPDATE flocks
       SET name = ?, stage = ?, female_count = ?, male_count = ?, mortality_count = ?, vaccine_notes = ?, status = ?
       WHERE id = ?`
    ).run(name, stage, femaleCount, maleCount, mortalityCount, vaccineNotes, status, id);

    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to update flock:', err);
    res.status(500).json({ error: 'Failed to update flock' });
  }
});

app.delete('/api/flocks/:id', (req, res) => {
  try {
    const id = toInt(req.params.id, 0);
    db.prepare(`DELETE FROM flocks WHERE id = ?`).run(id);
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to delete flock:', err);
    res.status(500).json({ error: 'Failed to delete flock' });
  }
});

// Daily Egg Log Routes
app.post('/api/egg-logs', (req, res) => {
  try {
    const body = req.body ?? {};
    const flockId = toInt(body.flockId, 0);
    const flock = db.prepare(`SELECT id FROM flocks WHERE id = ?`).get(flockId);
    if (!flock) {
      return res.status(400).json({ error: 'Valid flock is required.' });
    }

    const logDate = isValidDateStr(body.logDate) ? body.logDate : new Date().toISOString().slice(0, 10);
    const totalEggs = Math.max(0, toInt(body.totalEggs, 0));
    const crackedEggs = Math.max(0, Math.min(totalEggs, toInt(body.crackedEggs, 0)));
    const fertileEggs = Math.max(0, Math.min(totalEggs - crackedEggs, toInt(body.fertileEggs, totalEggs - crackedEggs)));
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : '';

    if (totalEggs <= 0) {
      return res.status(400).json({ error: 'Total eggs must be greater than 0.' });
    }

    db.prepare(
      `INSERT INTO daily_egg_logs (flock_id, log_date, total_eggs, fertile_eggs, cracked_eggs, notes)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(flockId, logDate, totalEggs, fertileEggs, crackedEggs, notes);

    res.status(201).json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to log eggs:', err);
    res.status(500).json({ error: 'Failed to log daily eggs' });
  }
});

app.delete('/api/egg-logs/:id', (req, res) => {
  try {
    const id = toInt(req.params.id, 0);
    db.prepare(`DELETE FROM daily_egg_logs WHERE id = ?`).run(id);
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to delete egg log:', err);
    res.status(500).json({ error: 'Failed to delete egg log' });
  }
});

// Chick Sales & Buyer Payment Routes
app.post('/api/sales', (req, res) => {
  try {
    const body = req.body ?? {};
    const buyerName = typeof body.buyerName === 'string' ? body.buyerName.trim().slice(0, 80) : '';
    if (!buyerName) {
      return res.status(400).json({ error: 'Buyer name is required.' });
    }
    const buyerPhone = typeof body.buyerPhone === 'string' ? body.buyerPhone.trim().slice(0, 30) : '';
    const itemType = ['day_old_chick', 'duckling', 'grown_bird', 'table_egg'].includes(body.itemType)
      ? body.itemType
      : 'day_old_chick';
    const quantity = Math.max(1, toInt(body.quantity, 0));
    const unitPrice = Math.max(0, toMoney(body.unitPrice, 0));
    const totalAmount = Math.round(quantity * unitPrice * 100) / 100;
    const paidAmount = Math.max(0, Math.min(totalAmount, toMoney(body.paidAmount, 0)));
    const batchId = body.batchId ? toInt(body.batchId) : null;
    const flockId = body.flockId ? toInt(body.flockId) : null;
    const saleDate = isValidDateStr(body.saleDate) ? body.saleDate : new Date().toISOString().slice(0, 10);
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 400) : '';

    const tx = db.transaction(() => {
      const result = db
        .prepare(
          `INSERT INTO chick_sales
            (batch_id, flock_id, buyer_name, buyer_phone, item_type, quantity, unit_price, total_amount, paid_amount, sale_date, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          batchId,
          flockId,
          buyerName,
          buyerPhone,
          itemType,
          quantity,
          unitPrice,
          totalAmount,
          paidAmount,
          saleDate,
          notes
        );

      if (paidAmount > 0) {
        db.prepare(
          `INSERT INTO buyer_payments (sale_id, amount, payment_date, note) VALUES (?, ?, ?, ?)`
        ).run(result.lastInsertRowid, paidAmount, saleDate, 'বিক্রির সময় নগদ জমা / Initial payment');
      }
    });

    tx();
    res.status(201).json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to record sale:', err);
    res.status(500).json({ error: 'Failed to record sale' });
  }
});

app.post('/api/sales/:id/payments', (req, res) => {
  try {
    const saleId = toInt(req.params.id, 0);
    const sale = db.prepare(`SELECT * FROM chick_sales WHERE id = ?`).get(saleId) as
      | Record<string, unknown>
      | undefined;
    if (!sale) {
      return res.status(404).json({ error: 'Sale record not found' });
    }

    const totalAmount = Number(sale.total_amount);
    const currentPaid = Number(sale.paid_amount);
    const remainingDue = Math.max(0, Math.round((totalAmount - currentPaid) * 100) / 100);

    const body = req.body ?? {};
    const amount = Math.min(remainingDue, Math.max(0, toMoney(body.amount, 0)));
    if (amount <= 0) {
      return res.status(400).json({ error: 'Payment amount must be greater than 0.' });
    }

    const paymentDate = isValidDateStr(body.paymentDate) ? body.paymentDate : new Date().toISOString().slice(0, 10);
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

    const tx = db.transaction(() => {
      db.prepare(`INSERT INTO buyer_payments (sale_id, amount, payment_date, note) VALUES (?, ?, ?, ?)`).run(
        saleId,
        amount,
        paymentDate,
        note
      );
      db.prepare(`UPDATE chick_sales SET paid_amount = ROUND(paid_amount + ?, 2) WHERE id = ?`).run(amount, saleId);
    });

    tx();
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to collect buyer payment:', err);
    res.status(500).json({ error: 'Failed to collect buyer payment' });
  }
});

app.delete('/api/sales/:id', (req, res) => {
  try {
    const id = toInt(req.params.id, 0);
    db.prepare(`DELETE FROM chick_sales WHERE id = ?`).run(id);
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to delete sale:', err);
    res.status(500).json({ error: 'Failed to delete sale' });
  }
});

// Expenses Routes
app.post('/api/expenses', (req, res) => {
  try {
    const body = req.body ?? {};
    const category = ['feed', 'electricity', 'medicine', 'egg_purchase', 'bird_purchase', 'other'].includes(
      body.category
    )
      ? body.category
      : 'other';
    const amount = Math.max(0, toMoney(body.amount, 0));
    if (amount <= 0) {
      return res.status(400).json({ error: 'Expense amount must be greater than 0.' });
    }
    const expenseDate = isValidDateStr(body.expenseDate) ? body.expenseDate : new Date().toISOString().slice(0, 10);
    const batchId = body.batchId ? toInt(body.batchId) : null;
    const flockId = body.flockId ? toInt(body.flockId) : null;
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 400) : '';

    db.prepare(
      `INSERT INTO expenses (category, amount, expense_date, batch_id, flock_id, description)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(category, amount, expenseDate, batchId, flockId, description);

    res.status(201).json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to create expense:', err);
    res.status(500).json({ error: 'Failed to create expense' });
  }
});

app.delete('/api/expenses/:id', (req, res) => {
  try {
    const id = toInt(req.params.id, 0);
    db.prepare(`DELETE FROM expenses WHERE id = ?`).run(id);
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to delete expense:', err);
    res.status(500).json({ error: 'Failed to delete expense' });
  }
});

// Sample Data & Backup Utilities
app.post('/api/demo-seed', (_req, res) => {
  try {
    seedDemoFarmData();
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to seed demo data:', err);
    res.status(500).json({ error: 'Failed to seed sample data' });
  }
});

app.post('/api/reset-data', (_req, res) => {
  try {
    clearAllFarmData();
    res.json(getFarmStateSnapshot());
  } catch (err) {
    console.error('Failed to reset data:', err);
    res.status(500).json({ error: 'Failed to reset farm data' });
  }
});

app.get('/api/export', (_req, res) => {
  try {
    const snapshot = getFarmStateSnapshot();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="khamaar-ledger-backup.json"');
    res.send(JSON.stringify(snapshot, null, 2));
  } catch (err) {
    console.error('Failed to export data:', err);
    res.status(500).json({ error: 'Failed to export backup' });
  }
});

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Khamaar Ledger running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
