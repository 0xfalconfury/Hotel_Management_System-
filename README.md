
<div align="center">
  <h1>🍽️ TableTap</h1>
  <p><strong>A Premium, Real-Time Restaurant Ordering & Management System</strong></p>
  
  [![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
  [![Express](https://img.shields.io/badge/Express-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
  [![PostgreSQL](https://img.shields.io/badge/PostgreSQL-316192?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
  [![Socket.io](https://img.shields.io/badge/Socket.io-010101?style=for-the-badge&logo=socketdotio&logoColor=white)](https://socket.io/)
</div>

---

## 📖 Overview

**TableTap** is an end-to-end, QR-based restaurant ordering platform. It bridges the gap between customers, kitchen staff, and restaurant administrators with real-time WebSocket updates, dynamic mobile banking integrations, and a stunning, mobile-first user interface.

### ✨ Key Features

- **📱 QR-Based Ordering:** Customers scan a table-specific QR code to instantly access the digital menu, place orders, and track them live.
- **💳 Dynamic Payment Workflows:** Admins can configure mobile banking methods (bKash, Nagad, Rocket, etc.). Customers submit transaction proofs (Txn ID, Sender Number) which admins can Accept or Reject with feedback.
- **👨‍🍳 Kitchen Display System (KDS):** A dedicated kitchen portal with audio chimes for new orders, status transitions, and print-ready kitchen tickets.
- **📊 Admin Dashboard:** Live sales graphs (only counting approved/paid transactions), menu management, table generation, and dynamic PDF report exports.
- **🎨 Premium UI/UX:** Mobile-first design, smooth transitions, floating effects, and a responsive layout featuring a custom hamburger drawer for navigation.

---
## Screen Shot
<img src="./image/8.png" style="height:300px" >
<img src="./image/9.png" style="height:300px" >
<img src="./image/1.png" style="height:300px" >
<img src="./image/2.png" style="height:300px" >
<img src="./image/4.png" style="height:300px" >
<img src="./image/5.png" style="height:300px" >
<img src="./image/6.png" style="height:300px" >



## 🛠️ Tech Stack

- **Frontend:** Vanilla HTML5, CSS3 (Custom Properties, Flexbox/Grid, Animations), JavaScript (ES6+), Socket.io Client.
- **Backend:** Node.js, Express.js.
- **Database:** PostgreSQL (using `pg` and `connect-pg-simple` for session storage).
- **Real-time:** Socket.io.
- **Security:** Bcrypt.js (password hashing), Express Rate Limit (login protection), Helmet (HTTP headers).
- **Utilities:** PDFKit (sales reports), QRCode (table generation).

---

## 🚀 Getting Started

### 1. Prerequisites
Ensure you have the following installed on your machine:
- [Node.js](https://nodejs.org/) (v16 or higher)
- [PostgreSQL](https://www.postgresql.org/) (running locally or remotely)

### 2. Installation
Clone the repository and install the dependencies:
```bash
git clone https://github.com/yourusername/tabletap.git
cd tabletap
npm install
```

### 3. Environment Configuration
Create a `.env` file in the root directory and populate it with your credentials:

```env
# Database Connection String
DATABASE_URL=postgres://postgres:yourpassword@localhost:5432/tabletap

# Server Configuration
PORT=3000
SESSION_SECRET=super_secret_string_change_me_in_production

# App Settings
CURRENCY=BDT
CANCELLATION_WINDOW_MINUTES=5
```

### 4. Database Initialization
Start the server. The application will automatically read `schema.sql` and create all necessary tables (Users, Menu, Orders, Transactions, Payment Methods).
```bash
node server.js
```

### 5. Create Staff Accounts
You cannot log in without staff accounts. Use the interactive CLI tools to manage them:

**Manage Admins:**
```bash
npm run create-admin
```
*(Provides an interactive menu to Add, View, Delete, or Change Passwords for Admins.)*

**Manage Kitchen Staff:**
```bash
npm run create-kitchen
```
*(Provides an interactive menu to Add, View, Delete, or Change Passwords for Kitchen Staff.)*

### 6. Start the Application
Run the development server (with auto-restart):
```bash
npm run dev
```
Or run in production mode:
```bash
npm start
```
The application will be available at `http://localhost:3000`.

---

## 🏗️ Project Structure

```text
├── public/                 # Static frontend assets
│   ├── app.js              # Customer menu, cart, and payment proof logic
│   ├── admin.js            # Admin dashboard, CRUD operations, approvals
│   ├── kitchen.js          # Kitchen display queue and status updates
│   ├── login.js            # Staff authentication handling
│   ├── styles.css          # Master stylesheet (Light theme, Premium UI)
│   ├── index.html          # Customer landing page & menu
│   ├── admin.html          # Admin dashboard shell
│   ├── kitchen.html        # Kitchen display shell
│   └── login.html          # Split-screen staff login
├── create-admin.js         # Interactive CLI for Admin management
├── create-kitchen.js       # Interactive CLI for Kitchen management
├── schema.sql              # PostgreSQL database schema
├── server.js               # Express server, API routes, Socket.io
├── package.json            # Dependencies and scripts
└── .env                    # Environment variables (ignored in git)
```

---

## 🔄 The Ordering & Payment Workflow

1. **Scan:** The customer scans the QR code on their table, loading `index.html?table=[UUID]`.
2. **Order:** They add items to the cart and place the order. The kitchen receives an instant WebSocket alert (and audio chime).
3. **Pay:** The customer is prompted to select a configured payment method (e.g., bKash), send the money, and input the **Amount Sent**, **Sender Number**, and **Transaction ID**.
4. **Approve:** The transaction appears in the Admin Dashboard under **Transactions**.
   - Admin **Accepts** -> Status is marked `paid` and the amount is injected into the sales graph.
   - Admin **Declines** -> Status is `rejected`, optionally with feedback (e.g., "Invalid Txn ID"). The customer sees this live on their status bar.
5. **Prepare & Serve:** The kitchen moves the order from `pending` -> `preparing` -> `ready` -> `served`. The customer tracks this live via the sticky status bar.

---

## ⚠️ Crucial Development Notes

### Route Ordering in `server.js`
When modifying API routes, ensure that:
```javascript
app.get("/api/orders/status", ...)
```
Is declared **ABOVE**:
```javascript
app.get("/api/orders/:id", ...)
```
If declared after, Express will interpret the word `"status"` as an order ID (e.g., `:id = "status"`), resulting in a SQL cast error.

### Payment Method Deletion
Payment methods can be deactivated or deleted. If deleted, historical transactions retain their `method_name` snapshot so old receipts remain accurate.

### Upgrading from older versions
If you pull new updates that modify `schema.sql` (e.g., adding new columns), `CREATE TABLE IF NOT EXISTS` will not update existing tables. You may need to manually `ALTER TABLE` or drop the affected tables and restart the server to let it rebuild. 



## 🤝 Contributing
Contributions, issues, and feature requests are welcome! 
1. Fork the project.
2. Create your feature branch (`git checkout -b feature/AmazingFeature`).
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`).
4. Push to the branch (`git push origin feature/AmazingFeature`).
5. Open a Pull Request.

## 📄 License
This project is licensed under the MIT License.
```
