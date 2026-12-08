#!/usr/bin/env node
require("dotenv").config();

const readline = require("readline");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

function ask(q) {
  return new Promise((resolve) => rl.question(q, (ans) => resolve(ans.trim())));
}

function askHidden(q) {
  return new Promise((resolve) => {
    const rlHidden = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const originalWrite = rlHidden._writeToOutput.bind(rlHidden);
    rlHidden._writeToOutput = function (string) {
      if (rlHidden.stdoutMuted) {
        if (string === q) originalWrite(string);
      } else originalWrite(string);
    };
    rlHidden.stdoutMuted = true;
    rlHidden.question(q, (ans) => {
      rlHidden.close();
      process.stdout.write("\n");
      resolve(ans);
    });
  });
}

async function viewKitchens() {
  const res = await pool.query("SELECT id, name, username, created_at FROM users WHERE role='kitchen' ORDER BY id");
  console.log("\n--- Current Kitchen Staff ---");
  if (!res.rowCount) console.log("No kitchen staff found.");
  res.rows.forEach(r => console.log(`[${r.id}] ${r.name} (@${r.username}) - Created: ${r.created_at.toLocaleDateString()}`));
  console.log("-----------------------------\n");
}

async function addKitchen() {
  const username = await ask("Username: ");
  const name = await ask("Display Name: ");
  const password = await askHidden("Password: ");
  if (!username || !password) return console.log("Cancelled: Username and password required.");
  
  const hash = await bcrypt.hash(password, 12);
  try {
    await pool.query("INSERT INTO users(name, username, password_hash, role) VALUES($1,$2,$3,'kitchen')", [name || 'Kitchen', username, hash]);
    console.log("✓ Kitchen staff created.");
  } catch (e) {
    console.log("✗ Error:", e.message);
  }
}

async function deleteKitchen() {
  await viewKitchens();
  const id = await ask("Enter ID to delete: ");
  if (!id) return;
  try {
    await pool.query("DELETE FROM users WHERE id=$1 AND role='kitchen'", [id]);
    console.log("✓ Kitchen staff deleted.");
  } catch (e) {
    console.log("✗ Error:", e.message);
  }
}

async function changePassword() {
  await viewKitchens();
  const id = await ask("Enter ID to change password: ");
  const password = await askHidden("New Password: ");
  if (!id || !password) return;
  
  const hash = await bcrypt.hash(password, 12);
  try {
    await pool.query("UPDATE users SET password_hash=$1 WHERE id=$2 AND role='kitchen'", [hash, id]);
    console.log("✓ Password updated.");
  } catch (e) {
    console.log("✗ Error:", e.message);
  }
}

async function main() {
  console.log("\n=== KITCHEN MANAGEMENT ===");
  console.log("1. View all kitchen staff");
  console.log("2. Add new kitchen staff");
  console.log("3. Delete kitchen staff");
  console.log("4. Change password");
  console.log("5. Exit");
  
  const choice = await ask("\nSelect option: ");
  switch (choice) {
    case "1": await viewKitchens(); break;
    case "2": await addKitchen(); break;
    case "3": await deleteKitchen(); break;
    case "4": await changePassword(); break;
    case "5": rl.close(); await pool.end(); process.exit(0);
    default: console.log("Invalid option.");
  }
  
  main();
}

main().catch(e => { console.error(e); process.exit(1); });