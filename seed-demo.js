const initSqlJs = require("sql.js");
const { promisify } = require("node:util");
const { randomBytes, scrypt: scryptCallback } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");

const scrypt = promisify(scryptCallback);

async function makePasswordHash(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}

async function seedDatabase(dbPath) {
  const resolvedPath = dbPath || path.join(__dirname, "data", "billing.sqlite");
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

  const SQL = await initSqlJs();
  let db;
  if (fs.existsSync(resolvedPath)) {
    try {
      db = new SQL.Database(fs.readFileSync(resolvedPath));
    } catch {
      db = new SQL.Database();
    }
  } else {
    db = new SQL.Database();
  }

  const run = (sql, params = []) => {
    try {
      if (params && params.length) db.run(sql, params);
      else db.run(sql);
      const lastID = db.exec("SELECT last_insert_rowid() AS id")[0]?.values[0][0] || 0;
      const changes = db.exec("SELECT changes() AS ch")[0]?.values[0][0] || 0;
      return Promise.resolve({ lastID, changes });
    } catch (err) {
      return Promise.reject(err);
    }
  };

  console.log("Resetting database at:", resolvedPath);

  // Enable foreign keys
  await run("PRAGMA foreign_keys = OFF");

  // Drop existing tables cleanly
  const tables = [
    "sessions",
    "payments",
    "invoice_items",
    "invoices",
    "quote_items",
    "quotes",
    "assets",
    "services",
    "customers",
    "user_permissions",
    "sales_permissions",
    "users",
    "settings",
  ];

  for (const tbl of tables) {
    await run(`DROP TABLE IF EXISTS ${tbl}`);
  }

  await run("PRAGMA foreign_keys = ON");

  // Create tables
  await run(`
    CREATE TABLE customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      segment TEXT NOT NULL DEFAULT 'Enterprise Tech',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      gstin TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await run(`
    CREATE TABLE services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      segment TEXT NOT NULL DEFAULT 'Web & App Development',
      description TEXT NOT NULL DEFAULT '',
      price_paise INTEGER NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );
  `);

  await run(`
    CREATE TABLE assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      segment TEXT NOT NULL DEFAULT 'Web Application',
      asset_value_paise INTEGER NOT NULL DEFAULT 0,
      annual_maintenance_paise INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      acquired_date TEXT NOT NULL DEFAULT '',
      renewal_date TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await run(`
    CREATE TABLE quotes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      issue_date TEXT NOT NULL,
      valid_until TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'sent',
      subtotal_paise INTEGER NOT NULL,
      tax_paise INTEGER NOT NULL,
      total_paise INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await run(`
    CREATE TABLE quote_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_id INTEGER NOT NULL REFERENCES quotes(id),
      service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
      description TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price_paise INTEGER NOT NULL,
      tax_rate REAL NOT NULL,
      line_total_paise INTEGER NOT NULL
    );
  `);

  await run(`
    CREATE TABLE invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      quote_id INTEGER REFERENCES quotes(id),
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'sent',
      subtotal_paise INTEGER NOT NULL,
      tax_paise INTEGER NOT NULL,
      discount_rate REAL NOT NULL DEFAULT 0,
      discount_paise INTEGER NOT NULL DEFAULT 0,
      total_paise INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await run(`
    CREATE TABLE invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
      description TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price_paise INTEGER NOT NULL,
      tax_rate REAL NOT NULL,
      line_total_paise INTEGER NOT NULL
    );
  `);

  await run(`
    CREATE TABLE payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      amount_paise INTEGER NOT NULL,
      payment_date TEXT NOT NULL,
      method TEXT NOT NULL DEFAULT 'Bank transfer',
      reference TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await run(`
    CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT ''
    );
  `);

  await run(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'sales', 'client')),
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await run(`
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await run(`
    CREATE TABLE sales_permissions (
      permission_key TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
    );
  `);

  await run(`
    CREATE TABLE user_permissions (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permission_key TEXT NOT NULL,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      PRIMARY KEY (user_id, permission_key)
    );
  `);

  // 1. Seed Business Settings (UAE)
  const defaultSettings = [
    ["business_name", "SMA Digital FZ-LLC"],
    ["business_email", "billing@smadigital.ae"],
    ["business_phone", "+971 4 512 8890"],
    ["business_address", "Level 14, Boulevard Plaza Tower 1, Downtown Dubai, UAE"],
    ["business_gstin", "100482910300003"],
    ["invoice_prefix", "INV"],
    ["payment_terms", "Payment due within 15 days via UAE Bank Transfer (IBAN) or Corporate Card"],
  ];
  for (const [k, v] of defaultSettings) {
    await run("INSERT INTO settings (key, value) VALUES (?, ?)", [k, v]);
  }

  // 2. Seed Default Permissions
  const permissions = [
    ["customers_view", 1],
    ["customers_manage", 1],
    ["services_view", 1],
    ["services_manage", 0],
    ["quotes", 1],
    ["invoices", 1],
    ["invoices_send", 1],
    ["payments", 1],
  ];
  for (const [perm, enabled] of permissions) {
    await run("INSERT INTO sales_permissions (permission_key, enabled) VALUES (?, ?)", [perm, enabled]);
  }

  // 3. Seed Users
  // Admin: admin / admin@123
  // Sales: sales / sales@123
  const adminCreds = await makePasswordHash("admin@123");
  const salesCreds = await makePasswordHash("sales@123");

  const adminResult = await run(
    "INSERT INTO users (username, display_name, role, password_salt, password_hash) VALUES (?, ?, ?, ?, ?)",
    ["admin", "Admin User", "admin", adminCreds.salt, adminCreds.hash]
  );
  const salesResult = await run(
    "INSERT INTO users (username, display_name, role, password_salt, password_hash) VALUES (?, ?, ?, ?, ?)",
    ["sales", "Sales User", "sales", salesCreds.salt, salesCreds.hash]
  );

  // Set user permissions for sales user
  for (const [perm, enabled] of permissions) {
    await run("INSERT INTO user_permissions (user_id, permission_key, enabled) VALUES (?, ?, ?)", [
      salesResult.lastID,
      perm,
      enabled,
    ]);
  }

  // 4. Seed Products across segments (UAE AED pricing, 5% VAT)
  const demoServices = [
    {
      name: "Enterprise Web Platform",
      segment: "Web & App Development",
      description: "Full-stack cloud-native enterprise portal with React frontend, Node.js API, bilingual EN/AR support, and automated CI/CD.",
      price_paise: 4500000, // AED 45,000
      tax_rate: 5.0,
      active: 1,
    },
    {
      name: "Cloud Infrastructure & DevOps Setup",
      segment: "Cloud & DevOps",
      description: "UAE region cloud infrastructure (AWS me-central-1 / GCP Doha), Docker containers, Kubernetes cluster, and 24/7 monitoring.",
      price_paise: 1850000, // AED 18,500
      tax_rate: 5.0,
      active: 1,
    },
    {
      name: "UI/UX Design System & Prototyping",
      segment: "Design & Branding",
      description: "Executive design system kit, bilingual RTL/LTR Figma prototypes, accessibility review, and engineering handoff.",
      price_paise: 1400000, // AED 14,000
      tax_rate: 5.0,
      active: 1,
    },
    {
      name: "Mobile Application (iOS & Android)",
      segment: "Web & App Development",
      description: "Cross-platform mobile app with UAE Pass / biometrics, push notifications, offline sync, and App Store / Google Play release.",
      price_paise: 3800000, // AED 38,000
      tax_rate: 5.0,
      active: 1,
    },
    {
      name: "Technical SEO & Performance Audit",
      segment: "Design & Branding",
      description: "Core Web Vitals optimization, Arabic & English structured schema, edge caching, and search performance reporting.",
      price_paise: 750000, // AED 7,500
      tax_rate: 5.0,
      active: 1,
    },
    {
      name: "Monthly Managed SLA Retainer",
      segment: "Managed Services",
      description: "Monthly technical retainer with security patching, encrypted backups, 99.95% uptime SLA, and 20 enhancement hours.",
      price_paise: 950000, // AED 9,500
      tax_rate: 5.0,
      active: 1,
    },
    {
      name: "UAE Payment Gateway Integration",
      segment: "Security & API",
      description: "Integration of Telr, Network International, Checkout.com, or Stripe UAE with webhook reconciliation and Apple Pay.",
      price_paise: 850000, // AED 8,500
      tax_rate: 5.0,
      active: 1,
    },
    {
      name: "Zero-Trust Security & SSL Suite",
      segment: "Security & API",
      description: "Enterprise WAF, automated TLS lifecycle, DDoS mitigation, and NESA / ISO-27001 readiness audit.",
      price_paise: 1200000, // AED 12,000
      tax_rate: 5.0,
      active: 1,
    },
    {
      name: "Managed Cloud Database & Backups",
      segment: "Cloud & DevOps",
      description: "High-availability PostgreSQL cluster management, automated point-in-time recovery, and UAE data-residency compliance.",
      price_paise: 1100000, // AED 11,000
      tax_rate: 5.0,
      active: 1,
    },
  ];

  for (const s of demoServices) {
    await run(
      "INSERT INTO services (name, segment, description, price_paise, tax_rate, active) VALUES (?, ?, ?, ?, ?, ?)",
      [s.name, s.segment, s.description, s.price_paise, s.tax_rate, s.active]
    );
  }

  // 5. Seed Customers across UAE industry segments
  const demoCustomers = [
    {
      name: "Al Noor Holdings LLC",
      segment: "Enterprise Tech",
      email: "accounts@alnoorholdings.ae",
      phone: "+971 4 389 4120",
      address: "Office 2104, Index Tower, DIFC, Dubai, UAE",
      gstin: "100234567800003",
    },
    {
      name: "Emirates Pulse Media FZ-LLC",
      segment: "Media & Creative",
      email: "finance@emiratespulse.ae",
      phone: "+971 2 645 7710",
      address: "twofour54 Media Zone, Yas Creative Hub, Abu Dhabi, UAE",
      gstin: "100345678900003",
    },
    {
      name: "Crescent Care Clinics LLC",
      segment: "Healthcare",
      email: "billing@crescentcare.ae",
      phone: "+971 4 421 9030",
      address: "Building 48, Dubai Healthcare City, Dubai, UAE",
      gstin: "100456789000003",
    },
    {
      name: "Jebel Ali Freight & Logistics",
      segment: "Logistics & Supply Chain",
      email: "ap@jafreight.ae",
      phone: "+971 4 881 5540",
      address: "JAFZA South Zone 3, Jebel Ali Free Zone, Dubai, UAE",
      gstin: "100567890100003",
    },
    {
      name: "Oasis Retail Group",
      segment: "Retail & E-Commerce",
      email: "treasury@oasisretail.ae",
      phone: "+971 6 534 2210",
      address: "Al Majaz Commercial Tower, Corniche Road, Sharjah, UAE",
      gstin: "100678901200003",
    },
    {
      name: "Gulf Horizon FinTech Ltd",
      segment: "FinTech & Banking",
      email: "finance@gulfhorizon.ae",
      phone: "+971 2 612 9800",
      address: "Al Khatem Tower, ADGM Square, Al Maryah Island, Abu Dhabi, UAE",
      gstin: "100789012300003",
    },
  ];

  for (const c of demoCustomers) {
    await run(
      "INSERT INTO customers (name, segment, email, phone, address, gstin) VALUES (?, ?, ?, ?, ?, ?)",
      [c.name, c.segment, c.email, c.phone, c.address, c.gstin]
    );
  }

  // 5b. Seed Client Portal User Accounts (linked to customers)
  // Client demo logins: client / client123, horizon / client123, nexus / client123
  const clientCreds = await makePasswordHash("client123");
  const clientAccounts = [
    { username: "client", display_name: "Acme Global (Client)", customer_id: 1 },
    { username: "horizon", display_name: "Horizon Health (Client)", customer_id: 3 },
    { username: "nexus", display_name: "Nexus Retail (Client)", customer_id: 5 },
  ];
  for (const ca of clientAccounts) {
    await run(
      "INSERT INTO users (username, display_name, role, customer_id, password_salt, password_hash) VALUES (?, ?, 'client', ?, ?, ?)",
      [ca.username, ca.display_name, ca.customer_id, clientCreds.salt, clientCreds.hash]
    );
  }

  // 5c. Seed Client Assets across segments
  const demoAssets = [
    // Acme Global Technologies (customer_id: 1) - Total Asset Value: ₹4,35,000
    {
      customer_id: 1,
      name: "Acme Enterprise Customer Portal",
      segment: "Web Application",
      asset_value_paise: 14500000, // ₹1,45,000
      annual_maintenance_paise: 2400000, // ₹24,000
      status: "active",
      acquired_date: "2026-06-15",
      renewal_date: "2027-06-15",
      notes: "Primary React + Node.js enterprise portal with SSO & analytics.",
    },
    {
      customer_id: 1,
      name: "Multi-Region GCP Kubernetes Cluster",
      segment: "Cloud Infrastructure",
      asset_value_paise: 9500000, // ₹95,000
      annual_maintenance_paise: 1800000, // ₹18,000
      status: "active",
      acquired_date: "2026-07-10",
      renewal_date: "2027-07-10",
      notes: "Production GKE cluster with automated failover and Prometheus alerts.",
    },
    {
      customer_id: 1,
      name: "Acme Field Ops Mobile App (iOS & Android)",
      segment: "Mobile Application",
      asset_value_paise: 11000000, // ₹1,10,000
      annual_maintenance_paise: 1500000, // ₹15,000
      status: "active",
      acquired_date: "2026-08-22",
      renewal_date: "2027-08-22",
      notes: "Cross-platform field operations app with offline sync.",
    },
    {
      customer_id: 1,
      name: "Zero-Trust WAF & API Security Gateway",
      segment: "Security & API",
      asset_value_paise: 5000000, // ₹50,000
      annual_maintenance_paise: 1200000, // ₹12,000
      status: "active",
      acquired_date: "2026-09-05",
      renewal_date: "2027-09-05",
      notes: "Rate limiting, DDoS shield, and automated SSL certificates.",
    },
    {
      customer_id: 1,
      name: "Acme Brand & Figma Design System v2",
      segment: "Design & Brand",
      asset_value_paise: 3500000, // ₹35,000
      annual_maintenance_paise: 500000, // ₹5,000
      status: "maintenance",
      acquired_date: "2026-10-01",
      renewal_date: "2027-10-01",
      notes: "Component library tokens currently undergoing dark-mode expansion.",
    },
    // Stellar Media Works (customer_id: 2)
    {
      customer_id: 2,
      name: "Stellar Digital Asset & Media Hub",
      segment: "Web Application",
      asset_value_paise: 8500000, // ₹85,000
      annual_maintenance_paise: 1200000,
      status: "active",
      acquired_date: "2026-07-01",
      renewal_date: "2027-07-01",
      notes: "High-bandwidth media preview and client approval portal.",
    },
    {
      customer_id: 2,
      name: "Stellar Brand Identity & UI Kit",
      segment: "Design & Brand",
      asset_value_paise: 4200000, // ₹42,000
      annual_maintenance_paise: 600000,
      status: "active",
      acquired_date: "2026-09-12",
      renewal_date: "2027-09-12",
      notes: "Typography, motion guidelines, and responsive web components.",
    },
    // Horizon Healthcare Solutions (customer_id: 3)
    {
      customer_id: 3,
      name: "Horizon Patient Care Mobile App",
      segment: "Mobile Application",
      asset_value_paise: 11500000, // ₹1,15,000
      annual_maintenance_paise: 2000000,
      status: "active",
      acquired_date: "2026-05-18",
      renewal_date: "2027-05-18",
      notes: "HIPAA-aligned teleconsultation and appointment booking app.",
    },
    {
      customer_id: 3,
      name: "Encrypted Clinical Cloud Database",
      segment: "Cloud Infrastructure",
      asset_value_paise: 6800000, // ₹68,000
      annual_maintenance_paise: 1400000,
      status: "active",
      acquired_date: "2026-06-20",
      renewal_date: "2027-06-20",
      notes: "Geo-redundant PostgreSQL with automated daily encrypted snapshots.",
    },
    {
      customer_id: 3,
      name: "24/7 Managed SLA & Uptime Suite",
      segment: "Managed Retainer",
      asset_value_paise: 3200000, // ₹32,000
      annual_maintenance_paise: 3000000,
      status: "active",
      acquired_date: "2026-10-01",
      renewal_date: "2027-10-01",
      notes: "99.95% uptime SLA with on-call incident response.",
    },
    // Vanguard Logistics Ltd (customer_id: 4)
    {
      customer_id: 4,
      name: "Fleet Telemetry & Dispatch Platform",
      segment: "Web Application",
      asset_value_paise: 13500000, // ₹1,35,000
      annual_maintenance_paise: 2200000,
      status: "active",
      acquired_date: "2026-04-10",
      renewal_date: "2027-04-10",
      notes: "Real-time GPS shipment tracking and route optimization.",
    },
    {
      customer_id: 4,
      name: "Port Edge CI/CD & Container Mesh",
      segment: "Cloud Infrastructure",
      asset_value_paise: 5300000, // ₹53,000
      annual_maintenance_paise: 1100000,
      status: "maintenance",
      acquired_date: "2026-09-15",
      renewal_date: "2027-09-15",
      notes: "Multi-region container orchestration pipeline.",
    },
    // Nexus Retail Dynamics (customer_id: 5)
    {
      customer_id: 5,
      name: "Nexus Omnichannel Storefront",
      segment: "Web Application",
      asset_value_paise: 9800000, // ₹98,000
      annual_maintenance_paise: 1600000,
      status: "active",
      acquired_date: "2026-07-20",
      renewal_date: "2027-07-20",
      notes: "High-conversion headless storefront with instant checkout.",
    },
    {
      customer_id: 5,
      name: "Razorpay & Stripe Payment Hub",
      segment: "Security & API",
      asset_value_paise: 4200000, // ₹42,000
      annual_maintenance_paise: 800000,
      status: "active",
      acquired_date: "2026-10-12",
      renewal_date: "2027-10-12",
      notes: "Unified payment orchestration with webhook reconciliation.",
    },
    {
      customer_id: 5,
      name: "Core Web Vitals & SEO Engine",
      segment: "Design & Brand",
      asset_value_paise: 2800000, // ₹28,000
      annual_maintenance_paise: 600000,
      status: "active",
      acquired_date: "2026-11-01",
      renewal_date: "2027-11-01",
      notes: "Edge caching, structured schema, and CDN optimization.",
    },
    // FinEdge Capital Partners (customer_id: 6)
    {
      customer_id: 6,
      name: "FinEdge Investor Portfolio Dashboard",
      segment: "Web Application",
      asset_value_paise: 16000000, // ₹1,60,000
      annual_maintenance_paise: 2800000,
      status: "active",
      acquired_date: "2026-08-05",
      renewal_date: "2027-08-05",
      notes: "Real-time wealth & NAV reporting portal for institutional clients.",
    },
    {
      customer_id: 6,
      name: "SOC-2 Compliance & Security Vault",
      segment: "Security & API",
      asset_value_paise: 7500000, // ₹75,000
      annual_maintenance_paise: 1500000,
      status: "active",
      acquired_date: "2026-09-20",
      renewal_date: "2027-09-20",
      notes: "Audit logging, KMS key rotation, and vulnerability scanning.",
    },
  ];

  for (const a of demoAssets) {
    await run(
      `INSERT INTO assets (customer_id, name, segment, asset_value_paise, annual_maintenance_paise, status, acquired_date, renewal_date, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.customer_id,
        a.name,
        a.segment,
        a.asset_value_paise,
        a.annual_maintenance_paise,
        a.status,
        a.acquired_date,
        a.renewal_date,
        a.notes,
      ]
    );
  }

  // 6. Seed Quotes across statuses (UAE 5% VAT, AED)
  // Quote 1: Accepted (Al Noor Holdings LLC)
  const q1 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000001",
      1,
      "2026-11-01",
      "2026-12-01",
      "accepted",
      6350000, // AED 63,500
      317500,  // AED 3,175 (5% VAT)
      6667500, // AED 66,675
      "Proposed Q4 DIFC enterprise web platform and UAE cloud infrastructure upgrade.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q1.lastID, 1, "Enterprise Web Platform", 1, 4500000, 5, 4725000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q1.lastID, 2, "Cloud Infrastructure & DevOps Setup", 1, 1850000, 5, 1942500]
  );

  // Quote 2: Sent (Crescent Care Clinics LLC)
  const q2 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000002",
      3,
      "2026-11-08",
      "2026-12-30",
      "sent",
      5200000, // AED 52,000
      260000,  // AED 2,600 (5% VAT)
      5460000, // AED 54,600
      "Estimate for Dubai Healthcare City patient mobile app and bilingual UI/UX system.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q2.lastID, 4, "Mobile Application (iOS & Android)", 1, 3800000, 5, 3990000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q2.lastID, 3, "UI/UX Design System & Prototyping", 1, 1400000, 5, 1470000]
  );

  // Quote 3: Sent (Oasis Retail Group)
  const q3 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000003",
      5,
      "2026-11-10",
      "2026-12-20",
      "sent",
      1600000, // AED 16,000
      80000,   // AED 800 (5% VAT)
      1680000, // AED 16,800
      "E-commerce performance optimization and Telr / Apple Pay checkout integration.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q3.lastID, 5, "Technical SEO & Performance Audit", 1, 750000, 5, 787500]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q3.lastID, 7, "UAE Payment Gateway Integration", 1, 850000, 5, 892500]
  );

  // Quote 4: Sent (Al Noor Holdings LLC - Phase 2 Security)
  const q4 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000004",
      1,
      "2026-12-12",
      "2027-01-15",
      "sent",
      2300000, // AED 23,000
      115000,  // AED 1,150 (5% VAT)
      2415000, // AED 24,150
      "Phase 2 Zero-Trust Security Suite & UAE Managed Cloud Database upgrade.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q4.lastID, 8, "Zero-Trust Security & SSL Suite", 1, 1200000, 5, 1260000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q4.lastID, 9, "Managed Cloud Database & Backups", 1, 1100000, 5, 1155000]
  );

  // Quote 5: Declined (Emirates Pulse Media FZ-LLC)
  const q5 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000005",
      2,
      "2026-09-18",
      "2026-10-18",
      "declined",
      3800000,
      190000,
      3990000,
      "Native mobile companion app (deferred to Q2 2027).",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q5.lastID, 4, "Mobile Application (iOS & Android)", 1, 3800000, 5, 3990000]
  );

  // Quote 6: Accepted (Gulf Horizon FinTech Ltd)
  const q6 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000006",
      6,
      "2026-12-01",
      "2027-01-01",
      "accepted",
      5700000, // AED 57,000
      285000,  // AED 2,850
      5985000, // AED 59,850
      "ADGM institutional investor dashboard and NESA security vault.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q6.lastID, 1, "Enterprise Web Platform", 1, 4500000, 5, 4725000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q6.lastID, 8, "Zero-Trust Security & SSL Suite", 1, 1200000, 5, 1260000]
  );

  // 7. Seed Invoices across months and statuses (UAE 5% VAT, AED)
  // Invoice 1: INV-000001 (Al Noor Holdings LLC - Paid with 5% discount)
  const inv1 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000001",
      1,
      null,
      "2026-08-15",
      "2026-08-30",
      "sent",
      4500000,
      225000,
      5.0,
      225000,
      4500000,
      "Milestone 1: Enterprise web platform core architecture and database setup.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv1.lastID, 1, "Enterprise Web Platform", 1, 4500000, 5, 4725000]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv1.lastID, 4500000, "2026-08-25", "Bank transfer", "IBAN-UAE-884920", "Full payment received via UAE IBAN transfer."]
  );

  // Invoice 2: INV-000002 (Emirates Pulse Media FZ-LLC - Partially Paid)
  const inv2 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000002",
      2,
      null,
      "2026-09-28",
      "2026-10-20",
      "sent",
      2150000,
      107500,
      0,
      0,
      2257500,
      "Bilingual brand design system and technical SEO audit handoff.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv2.lastID, 3, "UI/UX Design System & Prototyping", 1, 1400000, 5, 1470000]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv2.lastID, 5, "Technical SEO & Performance Audit", 1, 750000, 5, 787500]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv2.lastID, 1200000, "2026-10-05", "Bank transfer", "WIO-2026-894021", "First installment received."]
  );

  // Invoice 3: INV-000003 (Crescent Care Clinics LLC - Paid)
  const inv3 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000003",
      3,
      null,
      "2026-10-05",
      "2026-10-20",
      "sent",
      950000,
      47500,
      0,
      0,
      997500,
      "Monthly managed SLA retainer and 24/7 monitoring.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv3.lastID, 6, "Monthly Managed SLA Retainer", 1, 950000, 5, 997500]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv3.lastID, 997500, "2026-10-18", "Credit card", "TELR-7721094", "Settled via corporate Visa."]
  );

  // Invoice 4: INV-000004 (Jebel Ali Freight & Logistics - Overdue)
  const inv4 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000004",
      4,
      null,
      "2026-10-01",
      "2026-10-20",
      "sent",
      1850000,
      92500,
      0,
      0,
      1942500,
      "JAFZA DevOps CI/CD pipeline and UAE cloud cluster setup.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv4.lastID, 2, "Cloud Infrastructure & DevOps Setup", 1, 1850000, 5, 1942500]
  );

  // Invoice 5: INV-000005 (Oasis Retail Group - Sent with 10% promo discount)
  const inv5 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000005",
      5,
      null,
      "2026-12-15",
      "2027-01-10",
      "sent",
      850000,
      42500,
      10.0,
      85000,
      807500,
      "UAE Payment Gateway integration with Q4 partner discount.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv5.lastID, 7, "UAE Payment Gateway Integration", 1, 850000, 5, 892500]
  );

  // Invoice 6: INV-000006 (Al Noor Holdings LLC - Partially Paid)
  const inv6 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000006",
      1,
      q1.lastID,
      "2026-11-12",
      "2027-01-15",
      "sent",
      5650000,
      282500,
      0,
      0,
      5932500,
      "Phase 2: Mobile App & UAE Cloud Infrastructure deployment.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv6.lastID, 4, "Mobile Application (iOS & Android)", 1, 3800000, 5, 3990000]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv6.lastID, 2, "Cloud Infrastructure & DevOps Setup", 1, 1850000, 5, 1942500]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv6.lastID, 3500000, "2026-11-25", "Bank transfer", "ENBD-2026-99120", "Milestone advance 60% received via Emirates NBD."]
  );

  // Invoice 7: INV-000007 (Al Noor Holdings LLC - Pending/Sent)
  const inv7 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000007",
      1,
      null,
      "2026-12-20",
      "2027-01-20",
      "sent",
      1200000,
      60000,
      0,
      0,
      1260000,
      "Annual Zero-Trust WAF & SSL Security Suite renewal.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv7.lastID, 8, "Zero-Trust Security & SSL Suite", 1, 1200000, 5, 1260000]
  );

  // Invoice 8: INV-000008 (Gulf Horizon FinTech Ltd - Paid)
  const inv8 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000008",
      6,
      q6.lastID,
      "2026-12-05",
      "2026-12-20",
      "sent",
      5700000,
      285000,
      0,
      0,
      5985000,
      "ADGM institutional investor dashboard & NESA security vault delivery.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv8.lastID, 1, "Enterprise Web Platform", 1, 4500000, 5, 4725000]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv8.lastID, 8, "Zero-Trust Security & SSL Suite", 1, 1200000, 5, 1260000]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv8.lastID, 5985000, "2026-12-18", "Bank transfer", "FAB-884102", "Full settlement received via First Abu Dhabi Bank."]
  );

  const data = db.export();
  fs.writeFileSync(resolvedPath, Buffer.from(data));
  console.log("Demo seed successfully completed!");
  db.close();
}

if (require.main === module) {
  seedDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Error seeding database:", err);
      process.exit(1);
    });
}

module.exports = { seedDatabase };
