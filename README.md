# TableTap — QR Restaurant Ordering & Management System

A full-stack **Node.js**, **Express**, **PostgreSQL**, and **Socket.IO** restaurant ordering and management platform featuring three connected portals: a **Customer QR Ordering Portal**, a **Live Kitchen Display System**, and an **Admin Dashboard**.

---

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [1. Database Setup](#1-database-setup)
  - [2. Environment Configuration](#2-environment-configuration)
  - [3. Install Dependencies](#3-install-dependencies)
  - [4. Create Staff Accounts](#4-create-staff-accounts)
  - [5. Start the Server](#5-start-the-server)
- [Portals & Usage](#portals--usage)
- [Database Schema](#database-schema)
- [API Reference](#api-reference)
- [Real-Time Events (Socket.IO)](#real-time-events-socketio)
- [Production Notes](#production-notes)

---

## Features

### Customer Portal (`/`)
- **QR Table Recognition:** Customers scan a table-specific QR code (`/?table=<table_code>`) to start ordering without creating an account.
- **Interactive Menu:** Browse active categories (including nested sub-categories) and available menu items with descriptions, pricing, and images.
- **Cart & Order Management:** Place orders, add extra items to an active order, or cancel a `pending` order within the configured cancellation window.
- **Payment Proof Submission:** Select from admin-configured payment methods and submit transaction details (`sender_number`, `transaction_id`, `sent_amount`) for verification.
- **Live Status Tracking:** View real-time order progress (`pending` → `preparing` → `ready` → `served`) and payment verification feedback.

### Kitchen Display System (`/kitchen.html`)
- **Role-Protected Queue:** Authenticated access for `kitchen` staff.
- **Real-Time Updates:** Instant notifications via Socket.IO when new orders arrive or existing orders are modified.
- **Workflow Controls:** Transition orders through `pending`, `preparing`, `ready`, `served`, or `cancelled`.
- **Printable Tickets:** Print formatted kitchen order tickets directly from the display.

### Admin Dashboard (`/admin.html`)
- **Overview & Analytics:** Daily order count, paid revenue totals, pending order count, and a 7-day revenue chart.
- **Menu & Category Management:** Full CRUD for categories (with parent-child hierarchy) and menu items (availability toggles, pricing, descriptions, image URLs).
- **Table & QR Code Management:** Create, activate/deactivate, or delete tables and download 600px PNG QR codes for printing.
- **Order & Receipt Management:** Monitor all recent orders, update statuses, and generate printable customer receipts.
- **Payment Methods & Transaction Review:** Configure accepted payment methods and approve (`paid`) or reject (`rejected`) customer payment proofs with optional feedback.
- **PDF Sales Reports:** Export date-filtered sales and revenue reports as downloadable PDF files.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Runtime** | Node.js (v18+) |
| **Backend Framework** | Express 4 |
| **Database** | PostgreSQL (`pg`) |
| **Session Store** | `express-session` + `connect-pg-simple` |
| **Real-Time** | Socket.IO 4 |
| **Security** | `helmet`, `bcryptjs`, `express-rate-limit` |
| **Utilities** | `qrcode` (QR PNG generation), `pdfkit` (PDF reports), `dotenv` |
| **Frontend** | Vanilla HTML5, CSS3, and ES6+ JavaScript |

---

## Project Structure

```text
.
├── public/
│   ├── index.html          # Customer QR ordering portal
│   ├── app.js              # Customer portal client logic
│   ├── kitchen.html        # Kitchen display system UI
│   ├── kitchen.js          # Kitchen queue & Socket.IO logic
│   ├── admin.html          # Admin dashboard UI
│   ├── admin.js            # Admin CRUD, charts & transaction review
│   ├── login.html          # Staff authentication portal (Admin / Kitchen)
│   ├── login.js            # Login form handler
│   └── styles.css          # Shared application styles
├── server.js               # Express server, REST API, Socket.IO & DB init
├── schema.sql              # PostgreSQL tables, constraints & indexes
├── create-admin.js         # Interactive CLI for managing admin accounts
├── create-kitchen.js       # Interactive CLI for managing kitchen accounts
├── package.json            # Dependencies and npm scripts
└── .env                    # Environment configuration (gitignored)
```

---

## Getting Started

### Prerequisites

- **Node.js** v18 or newer
- **PostgreSQL** v14 or newer (with `pgcrypto` extension support)
- **npm**

### 1. Database Setup

Create a PostgreSQL database (for example, `hotel` or `restaurant_system`):

```sql
CREATE DATABASE restaurant_system;
```

> **Note:** You do not need to run `schema.sql` manually. On startup, `server.js` automatically executes `schema.sql` and `connect-pg-simple` creates the `session` table if missing.

### 2. Environment Configuration

Create a `.env` file in the project root with the following variables:

```env
PORT=3000
NODE_ENV=development
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/restaurant_system
SESSION_SECRET=replace_with_a_long_random_secret
CANCELLATION_WINDOW_MINUTES=5
CURRENCY=BDT
```

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP server port |
| `NODE_ENV` | `development` | Set to `production` when deploying over HTTPS (enables secure cookies and hides stack details) |
| `DATABASE_URL` | — | PostgreSQL connection string |
| `SESSION_SECRET` | — | Secret used to sign session cookies |
| `CANCELLATION_WINDOW_MINUTES` | `5` | Time window (in minutes) during which customers can cancel a `pending` order |
| `CURRENCY` | `BDT` | Currency code displayed on receipts and PDF reports |

### 3. Install Dependencies

```bash
npm install
```

### 4. Create Staff Accounts

Use the built-in interactive CLI tools to create and manage **Admin** and **Kitchen** accounts:

```bash
# Manage admin accounts (view, add, delete, change password)
npm run create-admin

# Manage kitchen staff accounts (view, add, delete, change password)
npm run create-kitchen
```

### 5. Start the Server

```bash
# Development mode (auto-restarts on file changes)
npm run dev

# Production mode
npm start
```

The server will start at `http://localhost:3000` (or your configured `PORT`).

---

## Portals & Usage

| Portal | URL | Access |
| :--- | :--- | :--- |
| **Customer Menu** | `http://localhost:3000/?table=<table_code>` | Public |
| **Staff Login** | `http://localhost:3000/login.html` | Staff |
| **Admin Dashboard** | `http://localhost:3000/admin.html` | Admin role required |
| **Kitchen Display** | `http://localhost:3000/kitchen.html` | Kitchen role required |

### Setting Up Table QR Codes
1. Sign in to the **Admin Dashboard** (`/login.html?role=admin`).
2. Navigate to **Restaurant tables**.
3. Add a table (e.g., `Table 01`).
4. Download its generated QR code PNG and place it on the physical table.

> **Tip:** QR codes encode the server's current protocol and host (`${req.protocol}://${req.get("host")}/?table=<table_code>`). For mobile devices on a local network or the internet, access the Admin Dashboard via your LAN IP or public HTTPS domain before downloading QR codes.

---

## Database Schema

Defined in [`schema.sql`](schema.sql):

- **`users`**: Staff accounts (`id`, `name`, `username`, `password_hash`, `role` ∈ `{'admin', 'kitchen'}`).
- **`categories`**: Menu categories with optional `parent_id` for sub-categories and `sort_order`.
- **`menu_items`**: Dishes/products linked to `categories`, with `price`, `description`, `image_url`, and `available` flag.
- **`restaurant_tables`**: Physical tables with a unique UUID `table_code` and `active` flag.
- **`orders`**: Customer orders linked to `restaurant_tables`, with unique `order_code`, `status` ∈ `{'pending', 'preparing', 'ready', 'served', 'cancelled'}`, `subtotal`, and `notes`.
- **`order_items`**: Line items linked to `orders` (captures `item_name` and `unit_price` snapshot at order time).
- **`payment_methods`**: Active payment channels (`name`, `account_number`, `active`).
- **`transactions`**: Customer-submitted payment proofs linked to `orders` and `payment_methods`, with `status` ∈ `{'pending', 'paid', 'rejected'}` and `admin_feedback`.

---

## API Reference

### Authentication & Session
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/me` | Public | Returns the current authenticated session user or `null` |
| `POST` | `/api/login` | Public (Rate-limited) | Authenticates `admin` or `kitchen` user (`20` requests / 15 min) |
| `POST` | `/api/logout` | Public | Destroys the current staff session |

### Customer (Public)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/menu` | Fetches active categories and available menu items |
| `GET` | `/api/table/:code` | Validates an active table QR UUID |
| `GET` | `/api/payment-methods` | Lists active payment methods |
| `POST` | `/api/orders` | Creates a new order for a valid table |
| `GET` | `/api/orders/status` | Fetches order & latest transaction status by `tableCode` (and optional `id`) |
| `POST` | `/api/orders/:id/add-items` | Appends items to an active, non-served/non-cancelled order |
| `POST` | `/api/orders/:id/cancel` | Cancels a `pending` order within `CANCELLATION_WINDOW_MINUTES` |
| `POST` | `/api/transactions` | Submits payment proof for an existing order |

### Staff (`admin` or `kitchen`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/staff/orders` | Lists orders from the last 2 days (up to 150) with line items |
| `PATCH` | `/api/staff/orders/:id/status` | Updates order status (`pending`, `preparing`, `ready`, `served`, `cancelled`) |
| `GET` | `/api/receipt/:id` | Returns order details, items, and currency for receipt printing |

### Admin Only (`admin` role)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` / `POST` / `PUT` / `DELETE` | `/api/admin/categories` (`/:id`) | Manage menu categories |
| `GET` / `POST` / `PUT` / `DELETE` | `/api/admin/items` (`/:id`) | Manage menu items |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/admin/tables` (`/:id`) | Manage restaurant tables |
| `GET` | `/api/admin/tables/:id/qr` | Downloads a 600×600 PNG QR code for the table |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/admin/payment-methods` (`/:id`) | Manage accepted payment methods |
| `GET` | `/api/admin/transactions` | Lists up to 200 recent transactions (`pending` prioritized first) |
| `PATCH` | `/api/admin/transactions/:id` | Marks a transaction `paid` or `rejected` with optional `feedback` |
| `GET` | `/api/admin/summary` | Returns today's totals and 7-day paid revenue series |
| `GET` | `/api/admin/report.pdf` | Downloads a PDF sales report (`?from=YYYY-MM-DD&to=YYYY-MM-DD`) |

---

## Real-Time Events (Socket.IO)

The server broadcasts the following events to connected clients:

- `new-order` — Emitted when a customer places a new order.
- `order-updated` — Emitted when items are added to an existing order.
- `order-status` — Emitted when an order's status changes (including customer cancellation).
- `menu-updated` — Emitted when an admin updates a menu item.
- `new-transaction` — Emitted when a customer submits payment proof.
- `transaction-updated` — Emitted when an admin approves or rejects a transaction.

---

## Production Notes

- **HTTPS & Cookies:** `server.js` sets `cookie.secure = true` when `NODE_ENV=production`. Ensure the app is served behind an HTTPS reverse proxy (e.g., Nginx, Caddy, or Cloudflare) with `trust proxy` configured if applicable.
- **Payment Verification:** Transaction submissions record customer-provided payment references for manual admin verification; no live payment gateway API is integrated out of the box.
- **Security Hardening:** Before deploying to a public environment, consider adding CSRF protection, regular PostgreSQL backups, and automated integration tests.
