import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BuyerPayment,
  ChickSale,
  DailyEggLog,
  Expense,
  FarmStateSnapshot,
  Flock,
  IncubatorBatch,
} from '../types/farm.ts';

export const INCUBATOR_MAX_CAPACITY = 188;

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'khamaar.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS incubator_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_code TEXT NOT NULL,
      species TEXT NOT NULL DEFAULT 'chicken',
      incubation_days INTEGER NOT NULL DEFAULT 21,
      source_type TEXT NOT NULL DEFAULT 'purchased',
      source_flock_id INTEGER,
      eggs_set INTEGER NOT NULL,
      set_date TEXT NOT NULL,
      candling_day7_infertile INTEGER NOT NULL DEFAULT 0,
      candling_lockdown_dead INTEGER NOT NULL DEFAULT 0,
      hatched_chicks INTEGER NOT NULL DEFAULT 0,
      chicks_for_flock INTEGER NOT NULL DEFAULT 0,
      chicks_for_sale INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'incubating',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS flocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      species TEXT NOT NULL DEFAULT 'chicken',
      breed_label TEXT NOT NULL DEFAULT '',
      stage TEXT NOT NULL DEFAULT 'brooder',
      female_count INTEGER NOT NULL DEFAULT 0,
      male_count INTEGER NOT NULL DEFAULT 0,
      mortality_count INTEGER NOT NULL DEFAULT 0,
      acquisition_type TEXT NOT NULL DEFAULT 'hatched',
      origin_batch_id INTEGER REFERENCES incubator_batches(id) ON DELETE SET NULL,
      start_date TEXT NOT NULL,
      vaccine_notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS daily_egg_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      flock_id INTEGER NOT NULL REFERENCES flocks(id) ON DELETE CASCADE,
      log_date TEXT NOT NULL,
      total_eggs INTEGER NOT NULL DEFAULT 0,
      fertile_eggs INTEGER NOT NULL DEFAULT 0,
      cracked_eggs INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS chick_sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER REFERENCES incubator_batches(id) ON DELETE SET NULL,
      flock_id INTEGER REFERENCES flocks(id) ON DELETE SET NULL,
      buyer_name TEXT NOT NULL,
      buyer_phone TEXT NOT NULL DEFAULT '',
      item_type TEXT NOT NULL DEFAULT 'day_old_chick',
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      sale_date TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS buyer_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES chick_sales(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      payment_date TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      expense_date TEXT NOT NULL,
      batch_id INTEGER REFERENCES incubator_batches(id) ON DELETE SET NULL,
      flock_id INTEGER REFERENCES flocks(id) ON DELETE SET NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

function mapBatch(row: Record<string, unknown>): IncubatorBatch {
  return {
    id: Number(row.id),
    batchCode: String(row.batch_code),
    species: row.species as IncubatorBatch['species'],
    incubationDays: Number(row.incubation_days),
    sourceType: row.source_type as IncubatorBatch['sourceType'],
    sourceFlockId: row.source_flock_id != null ? Number(row.source_flock_id) : null,
    eggsSet: Number(row.eggs_set),
    setDate: String(row.set_date),
    candlingDay7Infertile: Number(row.candling_day7_infertile),
    candlingLockdownDead: Number(row.candling_lockdown_dead),
    hatchedChicks: Number(row.hatched_chicks),
    chicksForFlock: Number(row.chicks_for_flock),
    chicksForSale: Number(row.chicks_for_sale),
    status: row.status as IncubatorBatch['status'],
    notes: String(row.notes ?? ''),
    createdAt: String(row.created_at),
  };
}

function mapFlock(row: Record<string, unknown>): Flock {
  return {
    id: Number(row.id),
    name: String(row.name),
    species: row.species as Flock['species'],
    breedLabel: String(row.breed_label ?? ''),
    stage: row.stage as Flock['stage'],
    femaleCount: Number(row.female_count),
    maleCount: Number(row.male_count),
    mortalityCount: Number(row.mortality_count),
    acquisitionType: row.acquisition_type as Flock['acquisitionType'],
    originBatchId: row.origin_batch_id != null ? Number(row.origin_batch_id) : null,
    startDate: String(row.start_date),
    vaccineNotes: String(row.vaccine_notes ?? ''),
    status: row.status as Flock['status'],
    createdAt: String(row.created_at),
  };
}

function mapEggLog(row: Record<string, unknown>): DailyEggLog {
  return {
    id: Number(row.id),
    flockId: Number(row.flock_id),
    logDate: String(row.log_date),
    totalEggs: Number(row.total_eggs),
    fertileEggs: Number(row.fertile_eggs),
    crackedEggs: Number(row.cracked_eggs),
    notes: String(row.notes ?? ''),
    createdAt: String(row.created_at),
  };
}

function mapPayment(row: Record<string, unknown>): BuyerPayment {
  return {
    id: Number(row.id),
    saleId: Number(row.sale_id),
    amount: Number(row.amount),
    paymentDate: String(row.payment_date),
    note: String(row.note ?? ''),
    createdAt: String(row.created_at),
  };
}

function mapSale(row: Record<string, unknown>, payments: BuyerPayment[]): ChickSale {
  return {
    id: Number(row.id),
    batchId: row.batch_id != null ? Number(row.batch_id) : null,
    flockId: row.flock_id != null ? Number(row.flock_id) : null,
    buyerName: String(row.buyer_name),
    buyerPhone: String(row.buyer_phone ?? ''),
    itemType: row.item_type as ChickSale['itemType'],
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    totalAmount: Number(row.total_amount),
    paidAmount: Number(row.paid_amount),
    saleDate: String(row.sale_date),
    notes: String(row.notes ?? ''),
    createdAt: String(row.created_at),
    payments,
  };
}

function mapExpense(row: Record<string, unknown>): Expense {
  return {
    id: Number(row.id),
    category: row.category as Expense['category'],
    amount: Number(row.amount),
    expenseDate: String(row.expense_date),
    batchId: row.batch_id != null ? Number(row.batch_id) : null,
    flockId: row.flock_id != null ? Number(row.flock_id) : null,
    description: String(row.description ?? ''),
    createdAt: String(row.created_at),
  };
}

export function getActiveIncubatorEggs(): number {
  const row = db
    .prepare(`SELECT COALESCE(SUM(eggs_set), 0) AS total FROM incubator_batches WHERE status = 'incubating'`)
    .get() as { total: number };
  return Number(row?.total ?? 0);
}

export function getFarmStateSnapshot(): FarmStateSnapshot {
  const batchRows = db
    .prepare(`SELECT * FROM incubator_batches ORDER BY set_date DESC, id DESC`)
    .all() as Record<string, unknown>[];
  const flockRows = db
    .prepare(`SELECT * FROM flocks ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, start_date DESC, id DESC`)
    .all() as Record<string, unknown>[];
  const eggLogRows = db
    .prepare(`SELECT * FROM daily_egg_logs ORDER BY log_date DESC, id DESC`)
    .all() as Record<string, unknown>[];
  const saleRows = db
    .prepare(`SELECT * FROM chick_sales ORDER BY sale_date DESC, id DESC`)
    .all() as Record<string, unknown>[];
  const paymentRows = db
    .prepare(`SELECT * FROM buyer_payments ORDER BY payment_date DESC, id DESC`)
    .all() as Record<string, unknown>[];
  const expenseRows = db
    .prepare(`SELECT * FROM expenses ORDER BY expense_date DESC, id DESC`)
    .all() as Record<string, unknown>[];

  const paymentsBySale = new Map<number, BuyerPayment[]>();
  for (const row of paymentRows) {
    const p = mapPayment(row);
    const list = paymentsBySale.get(p.saleId) ?? [];
    list.push(p);
    paymentsBySale.set(p.saleId, list);
  }

  const batches = batchRows.map(mapBatch);
  const activeEggsInIncubator = batches
    .filter((b) => b.status === 'incubating')
    .reduce((sum, b) => sum + b.eggsSet, 0);

  return {
    incubatorCapacity: INCUBATOR_MAX_CAPACITY,
    activeEggsInIncubator,
    remainingIncubatorSlots: Math.max(0, INCUBATOR_MAX_CAPACITY - activeEggsInIncubator),
    batches,
    flocks: flockRows.map(mapFlock),
    eggLogs: eggLogRows.map(mapEggLog),
    sales: saleRows.map((row) => mapSale(row, paymentsBySale.get(Number(row.id)) ?? [])),
    expenses: expenseRows.map(mapExpense),
  };
}

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

export function seedDemoFarmData() {
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM buyer_payments`).run();
    db.prepare(`DELETE FROM chick_sales`).run();
    db.prepare(`DELETE FROM daily_egg_logs`).run();
    db.prepare(`DELETE FROM expenses`).run();
    db.prepare(`DELETE FROM flocks`).run();
    db.prepare(`DELETE FROM incubator_batches`).run();

    // 1. Historical hatched batch that created the first Mother Flock
    const batch1 = db
      .prepare(
        `INSERT INTO incubator_batches
          (batch_code, species, incubation_days, source_type, source_flock_id, eggs_set, set_date, candling_day7_infertile, candling_lockdown_dead, hatched_chicks, chicks_for_flock, chicks_for_sale, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'BATCH-01',
        'chicken',
        21,
        'purchased',
        null,
        150,
        isoDaysAgo(175),
        14,
        8,
        122,
        52,
        70,
        'hatched',
        'প্রথম ব্যাচ — ৫২টি বাচ্চা মাদার মুরগি করার জন্য রাখা হয়েছে'
      );

    // 2. Mother Hen Flock grown from Batch-01
    const motherFlock = db
      .prepare(
        `INSERT INTO flocks
          (name, species, breed_label, stage, female_count, male_count, mortality_count, acquisition_type, origin_batch_id, start_date, vaccine_notes, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'মাদার ফ্লক-১ (দেশি)',
        'chicken',
        'উন্নত দেশি',
        'mother_flock',
        42,
        6,
        4,
        'hatched',
        batch1.lastInsertRowid,
        isoDaysAgo(154),
        'BCRDV, RDV, Fowl Pox সম্পন্ন',
        'active'
      );

    // 3. Purchased Duck Flock (showing multi-species support)
    const duckFlock = db
      .prepare(
        `INSERT INTO flocks
          (name, species, breed_label, stage, female_count, male_count, mortality_count, acquisition_type, origin_batch_id, start_date, vaccine_notes, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'হাঁসের ফ্লক-১ (খাকি ক্যাম্পবেল)',
        'duck',
        'Khaki Campbell',
        'mother_flock',
        18,
        4,
        0,
        'purchased',
        null,
        isoDaysAgo(90),
        'ডাক প্লেগ ভ্যাকসিন দেওয়া হয়েছে',
        'active'
      );

    // 4. Hatched second batch from Mother Flock-1 (sold chicks to market)
    const batch2 = db
      .prepare(
        `INSERT INTO incubator_batches
          (batch_code, species, incubation_days, source_type, source_flock_id, eggs_set, set_date, candling_day7_infertile, candling_lockdown_dead, hatched_chicks, chicks_for_flock, chicks_for_sale, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'BATCH-02',
        'chicken',
        21,
        'own_flock',
        motherFlock.lastInsertRowid,
        160,
        isoDaysAgo(32),
        12,
        6,
        136,
        20,
        116,
        'hatched',
        'নিজস্ব মাদার মুরগির ডিম থেকে ফোটানো প্রথম বাণিজ্যিক ব্যাচ'
      );

    // 5. Grower flock kept from Batch-02
    db.prepare(
      `INSERT INTO flocks
        (name, species, breed_label, stage, female_count, male_count, mortality_count, acquisition_type, origin_batch_id, start_date, vaccine_notes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'গ্রোয়ার ফ্লক-২ (নতুন ব্যাচ)',
      'chicken',
      'দেশি',
      'brooder',
      16,
      4,
      0,
      'hatched',
      batch2.lastInsertRowid,
      isoDaysAgo(11),
      'BCRDV ১ম ডোজ সম্পন্ন',
      'active'
    );

    // 6. Currently incubating batches inside the 188-egg incubator (96 + 48 = 144 / 188)
    const batch3 = db
      .prepare(
        `INSERT INTO incubator_batches
          (batch_code, species, incubation_days, source_type, source_flock_id, eggs_set, set_date, candling_day7_infertile, candling_lockdown_dead, hatched_chicks, chicks_for_flock, chicks_for_sale, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
      'BATCH-03',
      'chicken',
      21,
      'own_flock',
      motherFlock.lastInsertRowid,
      96,
      isoDaysAgo(10),
      7,
      0,
      0,
      0,
      0,
      'incubating',
      'সপ্তম দিনের ক্যান্ডলিংয়ে ৭টি অনুর্বর ডিম বাদ'
    );

    db.prepare(
      `INSERT INTO incubator_batches
        (batch_code, species, incubation_days, source_type, source_flock_id, eggs_set, set_date, candling_day7_infertile, candling_lockdown_dead, hatched_chicks, chicks_for_flock, chicks_for_sale, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'BATCH-04',
      'duck',
      28,
      'own_flock',
      duckFlock.lastInsertRowid,
      48,
      isoDaysAgo(4),
      0,
      0,
      0,
      0,
      0,
      'incubating',
      'হাঁসের ডিম — ২৮ দিনের সাইকেল, নিয়মিত স্প্রে চলছে'
    );

    // 7. Daily Egg Logs (last 7 days)
    const eggStmt = db.prepare(
      `INSERT INTO daily_egg_logs (flock_id, log_date, total_eggs, fertile_eggs, cracked_eggs, notes) VALUES (?, ?, ?, ?, ?, ?)`
    );
    const chickenCounts = [28, 30, 29, 32, 31, 33, 31];
    const duckCounts = [12, 13, 12, 14, 13, 14, 15];
    for (let i = 6; i >= 0; i--) {
      const totalC = chickenCounts[6 - i];
      const crackedC = i % 3 === 0 ? 1 : 0;
      eggStmt.run(
        motherFlock.lastInsertRowid,
        isoDaysAgo(i),
        totalC,
        totalC - crackedC - 2,
        crackedC,
        i === 0 ? 'সকালের সংগ্রহ' : ''
      );
      const totalD = duckCounts[6 - i];
      eggStmt.run(
        duckFlock.lastInsertRowid,
        isoDaysAgo(i),
        totalD,
        totalD - 1,
        0,
        ''
      );
    }

    // 8. Chick Sales & Buyer Dues
    const sale1 = db
      .prepare(
        `INSERT INTO chick_sales (batch_id, flock_id, buyer_name, buyer_phone, item_type, quantity, unit_price, total_amount, paid_amount, sale_date, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        batch2.lastInsertRowid,
        null,
        'মোঃ করিম মিয়া',
        '01712-445566',
        'day_old_chick',
        60,
        55,
        3300,
        2000,
        isoDaysAgo(9),
        '১ দিন বয়সী বাচ্চা বিক্রি (১৩০০ টাকা বাকি)'
      );

    db.prepare(
      `INSERT INTO buyer_payments (sale_id, amount, payment_date, note) VALUES (?, ?, ?, ?)`
    ).run(sale1.lastInsertRowid, 2000, isoDaysAgo(9), 'নগদ অগ্রিম');

    const sale2 = db
      .prepare(
        `INSERT INTO chick_sales (batch_id, flock_id, buyer_name, buyer_phone, item_type, quantity, unit_price, total_amount, paid_amount, sale_date, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        batch2.lastInsertRowid,
        null,
        'রফিকুল পোল্ট্রি হাউস',
        '01819-887766',
        'day_old_chick',
        56,
        55,
        3080,
        3080,
        isoDaysAgo(8),
        'সম্পূর্ণ নগদ পরিশোধ'
      );

    db.prepare(
      `INSERT INTO buyer_payments (sale_id, amount, payment_date, note) VALUES (?, ?, ?, ?)`
    ).run(sale2.lastInsertRowid, 3080, isoDaysAgo(8), 'সম্পূর্ণ পরিশোধ');

    const sale3 = db
      .prepare(
        `INSERT INTO chick_sales (batch_id, flock_id, buyer_name, buyer_phone, item_type, quantity, unit_price, total_amount, paid_amount, sale_date, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        null,
        motherFlock.lastInsertRowid,
        'সালমা খাতুন',
        '01911-332211',
        'table_egg',
        90,
        14,
        1260,
        760,
        isoDaysAgo(2),
        'বাজারে খাবার ডিম বিক্রি (৫০০ টাকা বাকি)'
      );

    db.prepare(
      `INSERT INTO buyer_payments (sale_id, amount, payment_date, note) VALUES (?, ?, ?, ?)`
    ).run(sale3.lastInsertRowid, 760, isoDaysAgo(2), 'নগদ জমা');

    // 9. Farm Expenses (including batch-linked Egg, Feed & Electricity costs)
    const expStmt = db.prepare(
      `INSERT INTO expenses (category, amount, expense_date, batch_id, flock_id, description) VALUES (?, ?, ?, ?, ?, ?)`
    );
    expStmt.run('egg_purchase', 1950, isoDaysAgo(175), batch1.lastInsertRowid, null, 'BATCH-01 এর জন্য ১৫০টি হ্যাচিং ডিম ক্রয়');
    expStmt.run('electricity', 580, isoDaysAgo(154), batch1.lastInsertRowid, null, 'BATCH-01 ইনকিউবেটর ও ব্রুডার বিদ্যুৎ');
    expStmt.run('feed', 2400, isoDaysAgo(18), null, motherFlock.lastInsertRowid, 'লেয়ার ফিড ১ বস্তা (৫০ কেজি)');
    expStmt.run('feed', 1350, isoDaysAgo(10), null, duckFlock.lastInsertRowid, 'হাঁসের খাবার ও শামুক গুঁড়া');
    expStmt.run('egg_purchase', 1100, isoDaysAgo(32), batch2.lastInsertRowid, null, 'BATCH-02 হ্যাচিং প্যাকেজিং ও ডিম');
    expStmt.run('feed', 950, isoDaysAgo(20), batch2.lastInsertRowid, null, 'BATCH-02 বাচ্চার স্টার্টার ফিড');
    expStmt.run('electricity', 650, isoDaysAgo(11), batch2.lastInsertRowid, null, 'BATCH-02 ইনকিউবেটর ও ব্রুডার বিদ্যুৎ বিল');
    expStmt.run('electricity', 480, isoDaysAgo(6), batch3.lastInsertRowid, null, 'BATCH-03 চলমান ইনকিউবেটর বিদ্যুৎ বিল');
    expStmt.run('medicine', 420, isoDaysAgo(5), batch2.lastInsertRowid, null, 'BCRDV ভ্যাকসিন ও ভিটামিন AD3E');
  });

  tx();
}

export function clearAllFarmData() {
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM buyer_payments`).run();
    db.prepare(`DELETE FROM chick_sales`).run();
    db.prepare(`DELETE FROM daily_egg_logs`).run();
    db.prepare(`DELETE FROM expenses`).run();
    db.prepare(`DELETE FROM flocks`).run();
    db.prepare(`DELETE FROM incubator_batches`).run();
  });
  tx();
}
