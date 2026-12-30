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

  // 1. Seed Business Settings
  const defaultSettings = [
    ["business_name", "SMADemo"],
    ["business_email", "billing@smadigital.in"],
    ["business_phone", "+91 93423 12115"],
    ["business_address", "SMA Digital Hub, Tamil Nadu, India"],
    ["business_gstin", "33ABCDE1234F1Z5"],
    ["invoice_prefix", "INV"],
    ["payment_terms", "Payment due within 15 days of invoice date"],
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

  // 4. Seed Services across segments
  const demoServices = [
    {
      name: "Enterprise Web Application",
      segment: "Web & App Development",
      description: "Full-stack cloud-native web application with React frontend, Node.js API, responsive UI/UX, database architecture, and automated CI/CD deployment.",
      price_paise: 12500000, // ₹1,25,000
      tax_rate: 18.0,
      active: 1,
    },
    {
      name: "Cloud Infrastructure & DevOps Setup",
      segment: "Cloud & DevOps",
      description: "Configuration of production cloud infrastructure on GCP/AWS, Docker containerization, Kubernetes cluster setup, and monitoring alerts.",
      price_paise: 4500000, // ₹45,000
      tax_rate: 18.0,
      active: 1,
    },
    {
      name: "UI/UX Design System & Prototyping",
      segment: "Design & Branding",
      description: "Comprehensive design system kit, interactive high-fidelity Figma prototypes, accessibility review, and design handoff specifications.",
      price_paise: 3500000, // ₹35,000
      tax_rate: 18.0,
      active: 1,
    },
    {
      name: "Mobile Application Development",
      segment: "Web & App Development",
      description: "Cross-platform mobile app development (iOS & Android) with push notifications, offline data sync, secure biometrics, and app store deployment.",
      price_paise: 9500000, // ₹95,000
      tax_rate: 18.0,
      active: 1,
    },
    {
      name: "Technical SEO & Speed Optimization",
      segment: "Design & Branding",
      description: "Comprehensive Core Web Vitals audit, speed optimization, structured data schema, crawl budget optimization, and search rankings report.",
      price_paise: 1800000, // ₹18,000
      tax_rate: 18.0,
      active: 1,
    },
    {
      name: "Monthly Managed Maintenance Retainer",
      segment: "Managed Services",
      description: "Monthly technical maintenance retainer including security patches, database backups, uptime monitoring (99.9%), and 20 hours of feature enhancements.",
      price_paise: 2500000, // ₹25,000
      tax_rate: 18.0,
      active: 1,
    },
    {
      name: "Payment Gateway & API Integration",
      segment: "Security & API",
      description: "Integration of Stripe, Razorpay, or PayPal payment gateways with webhook listeners, refund automation, and fraud detection compliance.",
      price_paise: 2200000, // ₹22,000
      tax_rate: 18.0,
      active: 1,
    },
    {
      name: "Zero-Trust Security & SSL Suite",
      segment: "Security & API",
      description: "Enterprise WAF, automated SSL/TLS certificate lifecycle, DDoS mitigation, and quarterly penetration testing.",
      price_paise: 3000000, // ₹30,000
      tax_rate: 18.0,
      active: 1,
    },
    {
      name: "Managed Cloud Database & Backups",
      segment: "Cloud & DevOps",
      description: "High-availability PostgreSQL/MySQL cluster management, automated point-in-time recovery, and read-replica scaling.",
      price_paise: 2800000, // ₹28,000
      tax_rate: 18.0,
      active: 1,
    },
  ];

  for (const s of demoServices) {
    await run(
      "INSERT INTO services (name, segment, description, price_paise, tax_rate, active) VALUES (?, ?, ?, ?, ?, ?)",
      [s.name, s.segment, s.description, s.price_paise, s.tax_rate, s.active]
    );
  }

  // 5. Seed Customers across industry segments
  const demoCustomers = [
    {
      name: "Acme Global Technologies",
      segment: "Enterprise Tech",
      email: "accounts@acmeglobal.demo",
      phone: "+1 (555) 789-0123",
      address: "742 Evergreen Terrace, Tech Park Sector 4, Silicon Bay, CA 94025",
      gstin: "27AAACA1234A1Z5",
    },
    {
      name: "Stellar Media Works",
      segment: "Media & Creative",
      email: "finance@stellarmedia.demo",
      phone: "+1 (555) 456-7890",
      address: "Floor 12, Skyline Media Center, Broadway District, NY 10001",
      gstin: "36BBBPS5678B1Z2",
    },
    {
      name: "Horizon Healthcare Solutions",
      segment: "Healthcare",
      email: "billing@horizonhealth.demo",
      phone: "+1 (555) 321-6540",
      address: "Building B, Medical Arts Center, West Lake Avenue, Chicago, IL 60601",
      gstin: "29AAACH9876C1Z4",
    },
    {
      name: "Vanguard Logistics Ltd",
      segment: "Logistics & Supply Chain",
      email: "invoices@vanguardlogistics.demo",
      phone: "+1 (555) 654-9870",
      address: "Terminal 5, Port Logistics Zone, Harbor Road, Seattle, WA 98101",
      gstin: "33AAACV4321D1Z8",
    },
    {
      name: "Nexus Retail Dynamics",
      segment: "Retail & E-Commerce",
      email: "admin@nexusretail.demo",
      phone: "+1 (555) 987-1234",
      address: "Commerce Hub Plaza, 500 Market Square, Austin, TX 78701",
      gstin: "07AAACN8765E1Z9",
    },
    {
      name: "FinEdge Capital Partners",
      segment: "FinTech & Banking",
      email: "treasury@finedge.demo",
      phone: "+91 98201 44550",
      address: "Tower B, Bandra Kurla Complex, Mumbai, MH 400051",
      gstin: "27AAACF4321G1Z3",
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

  // 6. Seed Quotes across statuses
  // Quote 1: Accepted (Acme Global)
  const q1 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000001",
      1, // Acme Global
      "2026-11-01",
      "2026-12-01",
      "accepted",
      17000000, // ₹1,70,000
      3060000,  // ₹30,600 (18%)
      20060000, // ₹2,00,600
      "Proposed Q4 technical infrastructure upgrade and web portal redesign.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q1.lastID, 1, "Enterprise Web Application", 1, 12500000, 18, 14750000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q1.lastID, 2, "Cloud Infrastructure & DevOps Setup", 1, 4500000, 18, 5310000]
  );

  // Quote 2: Sent (Horizon Healthcare)
  const q2 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000002",
      3, // Horizon Healthcare
      "2026-11-08",
      "2026-12-30",
      "sent",
      13000000, // ₹1,30,000
      2340000,  // ₹23,400
      15340000, // ₹1,53,400
      "Estimate for healthcare patient portal mobile app and interactive prototyping.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q2.lastID, 4, "Mobile Application Development", 1, 9500000, 18, 11210000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q2.lastID, 3, "UI/UX Design System & Prototyping", 1, 3500000, 18, 4130000]
  );

  // Quote 3: Sent (Nexus Retail)
  const q3 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000003",
      5, // Nexus Retail
      "2026-11-10",
      "2026-12-20",
      "sent",
      4000000, // ₹40,000
      720000,  // ₹7,200
      4720000, // ₹47,200
      "E-commerce speed optimization and checkout payment integration.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q3.lastID, 5, "Technical SEO & Speed Optimization", 1, 1800000, 18, 2124000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q3.lastID, 7, "Payment Gateway & API Integration", 1, 2200000, 18, 2596000]
  );

  // Quote 4: Sent (Acme Global - Phase 2 Security)
  const q4 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000004",
      1, // Acme Global
      "2026-12-12",
      "2027-01-15",
      "sent",
      5800000, // ₹58,000
      1044000, // ₹10,440
      6844000, // ₹68,440
      "Phase 2 Zero-Trust Security Suite & Managed Cloud Database upgrade.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q4.lastID, 8, "Zero-Trust Security & SSL Suite", 1, 3000000, 18, 3540000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q4.lastID, 9, "Managed Cloud Database & Backups", 1, 2800000, 18, 3304000]
  );

  // Quote 5: Declined (Stellar Media)
  const q5 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000005",
      2, // Stellar Media
      "2026-09-18",
      "2026-10-18",
      "declined",
      9500000,
      1710000,
      11210000,
      "Native mobile companion app (deferred to Q2 2027).",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q5.lastID, 4, "Mobile Application Development", 1, 9500000, 18, 11210000]
  );

  // Quote 6: Accepted (FinEdge Capital)
  const q6 = await run(
    `INSERT INTO quotes (quote_number, customer_id, issue_date, valid_until, status, subtotal_paise, tax_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "Q-000006",
      6, // FinEdge Capital
      "2026-12-01",
      "2027-01-01",
      "accepted",
      15500000,
      2790000,
      18290000,
      "Institutional investor dashboard and SOC-2 security vault.",
    ]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q6.lastID, 1, "Enterprise Web Application", 1, 12500000, 18, 14750000]
  );
  await run(
    `INSERT INTO quote_items (quote_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [q6.lastID, 8, "Zero-Trust Security & SSL Suite", 1, 3000000, 18, 3540000]
  );

  // 7. Seed Invoices across months and statuses
  // Invoice 1: INV-000001 (Acme Global - Paid with 5% discount)
  const inv1 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000001",
      1, // Acme Global
      null,
      "2026-08-15",
      "2026-08-30",
      "sent",
      12500000,
      2250000,
      5.0,
      625000,
      14125000,
      "Milestone 1: Web application core architecture and database setup.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv1.lastID, 1, "Enterprise Web Application", 1, 12500000, 18, 14750000]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv1.lastID, 14125000, "2026-08-25", "Bank transfer", "TXN-88492019", "Full payment received via NEFT/Wire."]
  );

  // Invoice 2: INV-000002 (Stellar Media - Partially Paid)
  const inv2 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000002",
      2, // Stellar Media
      null,
      "2026-09-28",
      "2026-10-20",
      "sent",
      5300000,
      954000,
      0,
      0,
      6254000,
      "Brand identity system and interactive high-fidelity prototype handoff.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv2.lastID, 3, "UI/UX Design System & Prototyping", 1, 3500000, 18, 4130000]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv2.lastID, 5, "Technical SEO & Speed Optimization", 1, 1800000, 18, 2124000]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv2.lastID, 3000000, "2026-10-05", "UPI", "UPI/2026/894021", "First installment received."]
  );

  // Invoice 3: INV-000003 (Horizon Healthcare - Paid)
  const inv3 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000003",
      3, // Horizon Healthcare
      null,
      "2026-10-05",
      "2026-10-20",
      "sent",
      2500000,
      450000,
      0,
      0,
      2950000,
      "Monthly managed maintenance and 24/7 technical monitoring retainer.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv3.lastID, 6, "Monthly Managed Maintenance Retainer", 1, 2500000, 18, 2950000]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv3.lastID, 2950000, "2026-10-18", "Credit Card", "CC-7721094", "Auto-settled corporate card."]
  );

  // Invoice 4: INV-000004 (Vanguard Logistics - Overdue)
  const inv4 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000004",
      4, // Vanguard Logistics
      null,
      "2026-10-01",
      "2026-10-20",
      "sent",
      4500000,
      810000,
      0,
      0,
      5310000,
      "DevOps automated CI/CD pipeline and multi-region cloud cluster setup.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv4.lastID, 2, "Cloud Infrastructure & DevOps Setup", 1, 4500000, 18, 5310000]
  );

  // Invoice 5: INV-000005 (Nexus Retail - Sent with 10% promo discount)
  const inv5 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000005",
      5, // Nexus Retail
      null,
      "2026-12-15",
      "2027-01-10",
      "sent",
      2200000,
      396000,
      10.0,
      220000,
      2376000,
      "Payment gateway integration with special Q4 early adopter promo discount.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv5.lastID, 7, "Payment Gateway & API Integration", 1, 2200000, 18, 2596000]
  );

  // Invoice 6: INV-000006 (Acme Global - Partially Paid from Quote 1)
  const inv6 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000006",
      1, // Acme Global
      q1.lastID,
      "2026-11-12",
      "2027-01-15",
      "sent",
      14000000,
      2520000,
      0,
      0,
      16520000,
      "Phase 2: Mobile App & Multi-Region GCP Cluster deployment.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv6.lastID, 4, "Mobile Application Development", 1, 9500000, 18, 11210000]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv6.lastID, 2, "Cloud Infrastructure & DevOps Setup", 1, 4500000, 18, 5310000]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv6.lastID, 10000000, "2026-11-25", "Bank transfer", "NEFT-2026-99120", "Milestone advance 60% received."]
  );

  // Invoice 7: INV-000007 (Acme Global - Pending/Sent)
  const inv7 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000007",
      1, // Acme Global
      null,
      "2026-12-20",
      "2027-01-20",
      "sent",
      3000000,
      540000,
      0,
      0,
      3540000,
      "Annual Zero-Trust WAF & SSL Security Suite renewal.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv7.lastID, 8, "Zero-Trust Security & SSL Suite", 1, 3000000, 18, 3540000]
  );

  // Invoice 8: INV-000008 (FinEdge Capital - Paid)
  const inv8 = await run(
    `INSERT INTO invoices (invoice_number, customer_id, quote_id, issue_date, due_date, status, subtotal_paise, tax_paise, discount_rate, discount_paise, total_paise, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      "INV-000008",
      6, // FinEdge Capital
      q6.lastID,
      "2026-12-05",
      "2026-12-20",
      "sent",
      15500000,
      2790000,
      0,
      0,
      18290000,
      "Institutional investor dashboard & SOC-2 security vault delivery.",
    ]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv8.lastID, 1, "Enterprise Web Application", 1, 12500000, 18, 14750000]
  );
  await run(
    `INSERT INTO invoice_items (invoice_id, service_id, description, quantity, unit_price_paise, tax_rate, line_total_paise)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [inv8.lastID, 8, "Zero-Trust Security & SSL Suite", 1, 3000000, 18, 3540000]
  );
  await run(
    `INSERT INTO payments (invoice_id, amount_paise, payment_date, method, reference, notes)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [inv8.lastID, 18290000, "2026-12-18", "Bank transfer", "RTGS-884102", "Full settlement received via RTGS."]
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
