# About This Project

**Why we built Smart Inventory Management System, how we built it, what technology does which job, and what we want it to do.**

Written in simple words, for everyone: shop owners, staff, partners and new team members.

---

## Contents

1. [The app in one minute](#1-the-app-in-one-minute)
2. [Why we built it](#2-why-we-built-it)
3. [Our main goals](#3-our-main-goals)
4. [Who uses the app](#4-who-uses-the-app)
5. [How we built it](#5-how-we-built-it)
6. [What is ready and what comes next](#6-what-is-ready-and-what-comes-next)
7. [The technology, in simple words](#7-the-technology-in-simple-words)
8. [How the parts work together](#8-how-the-parts-work-together)
9. [How we keep data safe](#9-how-we-keep-data-safe)
10. [How we check that it works](#10-how-we-check-that-it-works)
11. [What it costs](#11-what-it-costs)
12. [Our rules while building](#12-our-rules-while-building)

---

## 1. The app in one minute

This is an **online shop management app** for small businesses in India: retail shops, wholesalers and distributors.

With it, a shop can:

- make **bills** quickly, with **GST**, and take payment by **UPI**, cash or card;
- know its **stock** at any time;
- keep **customer accounts** (who owes money);
- send bills on **WhatsApp** and **e-mail**;
- see **reports** and download them as Excel, Word or PDF.

**Many businesses use the same app**, but each business sees **only its own data**. This kind of app is called **SaaS** (Software as a Service): businesses use it over the internet instead of installing it.

It works in a web browser, and in a **mobile app** for Android phones. The phone can make bills even without internet.

---

## 2. Why we built it

Small shops in India face the same problems every day:

| Problem | What happens |
|---|---|
| **Paper bills** | Slow at the counter. Bills get lost. Totals are wrong. |
| **Stock is a guess** | The shop does not know what is finished until a customer asks. Money is stuck in goods that do not sell. |
| **GST is hard** | Owners struggle with tax rates, CGST/SGST/IGST and the figures for GST returns. |
| **Credit ("udhaar") in a notebook** | It is hard to know who owes what, and to remind them politely. |
| **Good software is costly** | Many products charge high fees, or need a costly computer and licences. |
| **No safety** | Anyone can change or tear a page. There is no record of who did what. |
| **Only in the shop** | The owner cannot see sales from home or on the phone. |

**We built this app to solve these problems in one simple place, at low cost.**

---

## 3. Our main goals

1. **Fast and easy billing.** A cashier with little training can make a bill in seconds, with a barcode scanner or by tapping product pictures.
2. **Correct stock, always.** Every sale, damage or correction changes stock automatically, and every change is recorded.
3. **GST done right.** Correct tax on every bill, and a GST summary for returns.
4. **Customer accounts.** Know who owes money, take payments, send reminders.
5. **One app for many businesses, fully separate.** A business must never see another business's data.
6. **Pay only for what you use.** Each part (stock, GST, reports, WhatsApp…) can be switched on or off for each business.
7. **Never lose history.** Bills and stock records are never deleted or changed silently. Mistakes are fixed with a cancellation that stays on record.
8. **Safe sign-in and clear permissions.** Each person sees only what their job needs.
9. **Free software only.** The app is built only with free, open-source tools that allow business use, so there are no licence fees.
10. **Works on the phone, even without internet.** The phone makes bills without internet and sends them to the server by itself when the internet is back.

---

## 4. Who uses the app

| Person | What they do |
|---|---|
| **Super Admin** | Runs the platform: approves new businesses, chooses each business's plan and features. Cannot see any business's bills or stock. |
| **Owner** | Runs one business: settings, users, everything. |
| **Manager** | Daily work of the shop. |
| **Inventory Manager** | Products and stock. |
| **Billing Operator (cashier)** | Makes bills and takes payments. |
| **Accountant** | Payments, money due and GST reports. |
| **Staff** | Basic billing and product lookup. |

---

## 5. How we built it

### Step 1: Plan first

Before writing any code, we wrote a full **plan** (design documents). It covered:

- how the parts fit together;
- the database (where data is stored);
- how businesses are kept separate;
- sign-in and permissions;
- how stock, billing and GST must work;
- how the phone app works offline;
- the screens;
- the order of the work (the roadmap);
- which free libraries are allowed.

The owner reviewed and approved the plan. Only then did building start.

### Step 2: Build in phases, one at a time

We split the work into **phases**. Each phase adds one part of the app. A phase is finished only when:

- it works;
- its automatic tests pass;
- the owner has checked it.

Then it is saved ("committed") as one step in the project history.

| Phase | What it built |
|---|---|
| **0 · Tools** | The project folders, the database setup, automatic checks, and empty web and mobile apps. |
| **1 · Foundation** | Businesses, sign-in, passwords, two-factor sign-in, features, roles, permissions, users and the audit log. |
| **2 · Products** | Products, categories, units, barcodes, pictures, import from Excel, label printing. |
| **3 · Inventory** | The stock record, opening stock, stock in/out, damage, corrections, stock counts, batches and expiry. |
| **5 · Billing (part A)** | Customers, the billing counter, GST, invoices, payments, credit, printing. |
| **7 · Reports and notifications** | The dashboard, 16 reports, the bell, automatic bills on WhatsApp and e-mail, UPI QR payments. |
| **Extras** | Business logo and profile pictures; six colour themes; export to Excel, Word and PDF; page sizes on every list; the user guides. |
| **9 · Mobile app (part A)** | The Android app: sign-in, dashboard, stock, billing with barcode scan and UPI QR, sending bills, customers and payments. Only people allowed by their business and role can use it. |

> Phase numbers follow the original plan. Billing (5) was built before Purchases (4), because a shop gets value from billing from day one.

### Step 3: Keep a record of every decision

Every important choice is written down in a short **decision note**: what we chose, and why. Examples:

- why we use one server instead of many small ones;
- why we chose one PDF library and not another (licence);
- how exports work.

New team members can read these notes and understand the reasons.

---

## 6. What is ready and what comes next

**Ready today**

- Sign-in, businesses, users, roles, permissions, two-factor sign-in, audit log
- Products, categories, units, barcodes, labels, import
- Stock: opening stock, adjustments, counts, batches, expiry, stock card, ledger
- Billing counter with GST, UPI QR, cash, card, credit and advance
- Invoices, cancellations with refunds, payments, customer accounts
- Dashboard, 16 reports, exports to Excel, Word and PDF
- Notifications, WhatsApp and e-mail bills, reminders
- Business logo, profile pictures, colour themes
- The mobile app: dashboard, stock, billing with scan and UPI QR, customers and payments
- Billing on the phone without internet: bills, payments and new customers are kept on the phone and sent by themselves when the internet is back; a manager decides any problem on the web

**Coming next**

| Part | What it will add |
|---|---|
| **Purchases and suppliers (Phase 4)** | Buying from suppliers, goods received, purchase bills, supplier payments. |
| **More sales documents (Phase 5 part B)** | Quotations, sales orders, sales returns, credit notes. |
| **Finance (Phase 6)** | Cash and bank accounts, cash drawer, expenses, profit and loss. |
| **Many branches (Phase 8)** | More shops and warehouses, moving stock between them. |
| **Going live (Phase 10)** | Security review, speed tests, automatic backups, installation on a server, all manuals. |

---

## 7. The technology, in simple words

Think of the app like a restaurant:

- The **web app** is the **dining room**: what people see and touch.
- The **server** is the **kitchen**: where the real work and checks happen.
- The **database** is the **store room**: where everything is kept safely.

### The main parts

| Part | Technology | What it does, in simple words |
|---|---|---|
| **Server (the kitchen)** | **C#** language with **.NET 10** and **ASP.NET Core** (from Microsoft, free) | Receives every request, checks who is asking and whether they are allowed, applies all the business rules (stock, GST, billing), and saves the data. |
| **Database (the store room)** | **PostgreSQL** (free) | Stores everything: businesses, users, products, stock, bills, payments. It also has its own guard that keeps each business's rows separate. |
| **Talking to the database** | **Entity Framework Core** and **Npgsql** | Lets the server read and write the database safely, without hand-written database commands. |
| **Sign-in** | **ASP.NET Core Identity** and **JWT tokens** | Keeps passwords safe (scrambled, never stored as plain text) and gives each signed-in person a short-lived "entry pass". |
| **Checking input** | **FluentValidation** | Checks every form before saving: no empty names, no wrong numbers. |
| **Web app (the dining room)** | **React** with **TypeScript** | The screens you use in the browser. TypeScript catches many mistakes before the app runs. |
| **Look and design** | **Tailwind CSS**, **Lucide** icons, free fonts | Colours, spacing, buttons and icons. The six colour themes live here. |
| **Fast screens** | **Vite** and **TanStack Query** | Vite builds the web app quickly. TanStack Query loads data and keeps screens up to date. |
| **Barcodes and QR codes** | **bwip-js** | Draws barcodes on labels and the UPI QR code on the bill. |
| **Phone app** | **React Native** with **Expo** | The Android (and later iPhone) app. It uses the same server and shares code with the web app. |
| **Phone camera** | **expo-camera** | Reads barcodes with the phone camera. It does not record anything. |
| **Safe storage on the phone** | **expo-secure-store** | Keeps the sign-in safely in the phone's locked storage, so the user stays signed in. |
| **Moving between screens** | **React Navigation** | The tabs at the bottom and the screens of the phone app. |
| **Shared code** | Our own **shared package** | Code used by both the web and phone apps, so both talk to the server the same way. |
| **Excel and Word files** | **Open XML SDK** (from Microsoft, free) | Makes the Excel and Word downloads of reports and lists. |
| **PDF files** | **PdfPig** (free) | Makes the PDF downloads of reports and the dashboard. |
| **E-mail** | **MailKit** (free) | Sends bills from the business's own mailbox. |
| **WhatsApp** | **Meta WhatsApp Cloud API** | Sends bills, receipts and reminders from the business's WhatsApp Business number. |
| **Logs** | **Serilog** | Writes a diary of what the server does, to find problems. |
| **API documents** | **OpenAPI** and **Swagger** | A list of every server address, for developers. |

### Tools for building and running

| Tool | What it does |
|---|---|
| **Visual Studio** | The program where the code is written and run (press F5). |
| **Docker** | Runs the database in a sealed box on the computer, the same way everywhere. |
| **Caddy** | For the live server: gives the website its secure "https" lock for free. |
| **Git and GitHub** | Keep every version of the code and the history of every change. |
| **GitHub Actions** | Checks the code automatically every time it is uploaded. |
| **xUnit, Shouldly, Testcontainers** | Automatic tests for the server, run against a real database. |
| **Vitest and Testing Library** | Automatic tests for the web screens. |
| **Oxlint** | Checks the web code for common mistakes. |

---

## 8. How the parts work together

What happens when a cashier saves a bill:

1. The cashier clicks **Save & print** in the **web app**.
2. The web app sends the bill to the **server**, with the cashier's entry pass.
3. The server checks, in this order:
   1. Is this person signed in?
   2. Is their business active?
   3. Is billing switched on for this business?
   4. Is this person allowed to make bills?
4. The server checks the bill:
   - prices and discounts;
   - stock;
   - GST;
   - the customer's credit limit.
5. In **one single step**, the server saves the bill, reduces the stock, records the payment and updates the customer's account. Either all of it is saved, or none of it. Half a bill is never saved.
6. The server answers. The web app prints the bill.
7. In the background, the server sends the bill on **WhatsApp** or **e-mail**, and puts a message in the owner's **bell**.

```
  Browser (web app)  ──►  Server (.NET)  ──►  Database (PostgreSQL)
        ▲                     │
        └──── answer ─────────┤
                              ├──►  WhatsApp (Meta)
                              └──►  E-mail (business mailbox)
```

---

## 9. How we keep data safe

**Each business is kept separate, in four ways.**
1. The server learns the business only from the signed-in person's entry pass, never from the screen.
2. Every database search is filtered by business.
3. Every record is tied to its business, so records cannot be linked across businesses.
4. The database itself refuses to show one business's rows to another.

If one guard ever failed, the others would still stop it.

**Other safety measures**

- **Passwords are scrambled** and never stored as plain text.
- **Locked after many wrong passwords**, for 15 minutes.
- **Two-factor sign-in** (a code from a phone app) for extra safety, with backup codes for a lost phone. Each person, the Super Admin too, turns it on or off.
- **The server checks everything.** Hiding a button on the screen is only for comfort. The server always checks permission again.
- **Features and permissions are separate.** The Super Admin decides what a business has. The Owner decides what each person may do.
- **Nothing important is deleted.** Bills are cancelled, not deleted. Stock changes are reversed, not erased. Switching a feature off keeps its data.
- **No double bills.** Each bill has a unique ID, so clicking Save twice, or a bad network, cannot create two bills.
- **Audit log.** Every important change records who did it, when, and what changed.
- **Secrets stay secret.** Passwords and keys are never put in the web app's code.

---

## 10. How we check that it works

- **Automatic tests:**
  - about **250 tests** check the server, against a real PostgreSQL database;
  - about **80 tests** check the web screens.
  - They run after every change.
- **Important rules have their own tests**, for example:
  - one business can never see another business's data;
  - stock always matches its history;
  - a switched-off feature is refused;
  - Excel, Word and PDF files open correctly.
- **Licence check:** a script checks every library. The build fails if any library is not free for business use.
- **Code checks:** the code must have no warnings, and must follow the same style everywhere.
- **The owner checks each phase** before it is saved.

---

## 11. What it costs

- **All the software used to build the app is free.** About 130 server libraries and 500 web and phone libraries are checked, and all allow business use.
- **Running it on your own computer costs nothing.**
- **Money is needed only for:**
  - WhatsApp messages: Meta charges about ₹0.12 per message, paid by each business;
  - a server and a web address, when the app goes live for customers;
  - Google Play (US$25, one time) to put the phone app in the store;
  - Apple (US$99 a year), only if an iPhone app is wanted.

---

## 12. Our rules while building

These rules came from the project's main instructions, and every phase follows them:

1. **Never let one business see another business's data.**
2. **Never trust the screen for who the business is.** The server works it out.
3. **Check every action on the server**, not only on the screen.
4. **Never change stock without a record** of the change.
5. **Save billing and stock together**, all or nothing.
6. **Never create duplicate bills.**
7. **Never delete issued bills.** Cancel them, and keep both.
8. **Switching a feature off never deletes its data.**
9. **Keep features (what a business has) separate from permissions (what a person may do).**
10. **Use only free, open-source tools that allow business use**, and keep a list of every one with its licence.
11. **Never put secrets in the web app.**
12. **Build one phase at a time**, and save the work only when the owner says so.
