# Application Guide

**What is in this guide:** every screen, every option and every report of **Smart Inventory Management System**, explained in simple words.

**Who it is for:** shop owners, managers, cashiers and staff. You do not need computer knowledge.

**How to do a job step by step:** see the [User Manual](user-manual.md).

---

## Contents

1. [Words you will see](#1-words-you-will-see)
2. [Before you start](#2-before-you-start)
3. [Signing in](#3-signing-in)
4. [The main screen](#4-the-main-screen)
5. [Dashboard](#5-dashboard)
6. [Products](#6-products)
7. [Inventory (stock)](#7-inventory-stock)
8. [Sales & Billing (the billing counter)](#8-sales--billing-the-billing-counter)
9. [Invoices & Payments](#9-invoices--payments)
10. [Customers](#10-customers)
11. [Reports](#11-reports)
12. [Notifications](#12-notifications)
13. [User Management](#13-user-management)
14. [Audit Logs](#14-audit-logs)
15. [Business Settings](#15-business-settings)
16. [My account](#16-my-account)
17. [Lists, pages and export](#17-lists-pages-and-export)
18. [Super Admin screens](#18-super-admin-screens)
19. [The mobile app](#19-the-mobile-app)
20. [Menus that are coming later](#20-menus-that-are-coming-later)
21. [Messages you may see](#21-messages-you-may-see)

---

## 1. Words you will see

| Word | What it means |
|---|---|
| **Business** | Your shop or company in the app. Each business sees only its own data. |
| **Branch** | One shop location of your business. |
| **Warehouse** | A place where stock is kept, like a shop floor or a store room. A branch has at least one warehouse. |
| **Product** | One thing you sell, like "Lux Soap 100 g". |
| **SKU** | The product's own short code, like P00001. The app can make it for you. |
| **Barcode** | The black lines on a packet. A scanner reads it. |
| **Unit** | How you count a product: piece (PCS), kilogram (KG), box (BOX) and so on. |
| **Base unit** | The smallest unit you count stock in. Example: PCS. |
| **Pack unit** | A bigger pack you buy or sell, like "Box of 12". |
| **Stock** | How many pieces you have. |
| **On hand** | Stock that is physically in the warehouse. |
| **Reserved** | Stock kept aside for someone. |
| **Available** | Stock you can sell. Available = on hand − reserved. |
| **Minimum stock** | When stock falls to this number, the app warns you. |
| **Average cost** | The average price you paid for one piece. |
| **Stock value** | How much your stock is worth at average cost. |
| **Batch** | A group of the same product made together, with one batch number. |
| **Expiry date** | The last date a product can be used. |
| **GST** | Goods and Services Tax. |
| **CGST / SGST** | GST split in two when the customer is in your state. |
| **IGST** | GST when the customer is in another state. |
| **GSTIN** | The 15-character GST number of a business. |
| **HSN / SAC code** | The GST code of a product or service. |
| **Taxable value** | Price before GST. |
| **Tax invoice** | A bill with GST, from a GST-registered business. |
| **Bill of supply** | A bill without GST, from a business that is not registered or is under the Composition scheme. |
| **Invoice / Bill** | The paper (or PDF) you give the customer after a sale. |
| **Walk-in customer** | A customer you do not save in the app. |
| **On credit** | The customer pays later. |
| **Advance** | Money a customer gave before the bill. It is kept and used on a later bill. |
| **Balance / Due** | Money the customer still has to pay. |
| **Ledger** | The full list of a customer's bills and payments, with the running balance. |
| **Receipt** | Proof of a payment received. |
| **Refund** | Money given back to the customer. |
| **Round off** | Small change to make the bill a whole rupee. |
| **Margin** | Profit as a percentage of the sale. |
| **Financial year** | 1 April to 31 March. |
| **Feature** | A part of the app your business has switched on, like Inventory or GST. |
| **Role** | A job type, like Owner or Cashier. A role decides what a person may do. |
| **Permission** | One thing a person may do, like "see costs". |
| **Audit log** | A record of who changed what, and when. |
| **Export** | Download the data as a file (Excel, Word or PDF). |

---

## 2. Before you start

**Why you may not see a menu or a button:**

- Your business may not have that **feature** switched on. Only the Super Admin can switch features on.
- Your **role** may not allow it. Only the Owner can change roles.

If you need something you cannot see, ask your Owner.

**The app keeps history safe:**

- A saved bill is never changed or deleted. It can only be **cancelled**, and the cancelled bill stays on record.
- Stock changes are never deleted. To undo one, you **cancel** it, and the app adds a reverse entry.
- Products and customers are not deleted. They are **archived** or **made inactive**.
- When a feature is switched off, its old data is kept. It comes back when the feature is switched on again.

---

## 3. Signing in

### Sign in screen

| Box | What to type |
|---|---|
| **User name** | The user name your Owner gave you. You can also type your e-mail. |
| **Password** | Your password. Click the **eye** at the end of the box to see what you typed; click it again to hide it. |
| **Authenticator code** | Shown only if your account uses two-factor sign-in. Type the 6-digit code from the app on your phone. |
| **Lost your phone? Use a backup code** | Shown with the authenticator code. Type one of your saved backup codes instead. Each code works once. |

- If you type a wrong password many times, your account is **locked** for 15 minutes. Your Owner can unlock it.
- The link **Forgot password?** helps you choose a new password. See *Forgot password* below.
- There is no **Register** link here. The register screen opens only from its own address (ending in **/register**), which the app owner gives.

### Forgot password

1. **Forgot password** screen: type your **User name or e-mail**, then **Send code**.
2. **Choose a new password** screen:

| Box or button | What it means |
|---|---|
| **Code from the e-mail** | A 6-digit code sent to your e-mail. It works for **15 minutes**. Look in the spam folder too. |
| **New password**, **Confirm new password** | At least 10 characters, with a small letter and a number. |
| **Save new password** | Saves it. You are signed out everywhere; sign in again with the new password. |
| **Send the code again** | Sends a new code. You can use it after 1 minute. |

- The code comes from your business's mailbox (**Business Settings → E-mail**).
- **No e-mail?** If you have no e-mail address, or your business has no mailbox, no code comes. Your **Owner** gets a notification *"… forgot their password"* and resets it for you.
- After **5 wrong codes** the code stops working. Ask for a new one.
- The screen always says the same thing, so nobody can use it to find out which user names exist.

### Register your business

Use this only once, to open a new business account.

| Box | What it means |
|---|---|
| **Business name** | The name people know your shop by. |
| **Legal name** | The registered name, only if it is different. |
| **Business code** | A short code, like SHARMA-STORES. 3–30 letters, numbers or hyphens, starting with a letter. **It cannot be changed later.** |
| **Your full name** | Your name. You become the Owner (administrator). |
| **User name** | The name you will sign in with. |
| **Email**, **Mobile** | Your contact details. |
| **Password**, **Confirm password** | At least 10 characters, with a small letter and a number. |

After you register, the app may say **"waiting for approval"**. Then the Super Admin must approve your business before you can sign in.

### Choose a new password

If your Owner gave you a **temporary password**, the app asks you to choose your own password the first time you sign in.

---

## 4. The main screen

- **Left side menu:** the parts of the app you can use. Your business logo and name are at the top.
- **Top bar:** your business name and branch, the **bell** (notifications) and your name.
- **Bottom left:** your picture and name. Click it to open **My account**. **Logout** signs you out.

---

## 5. Dashboard

The first screen after sign in. It shows how your business is doing today. You see only the parts your role allows.

**Stock cards**

| Card | What it shows |
|---|---|
| **Products** | How many active products, and in how many categories. |
| **Stock available** | All units of all products added together. |
| **Low stock** | Products at or below their minimum stock. |
| **Out of stock** | Products with nothing left to sell. |
| **Stock value** | Value of all stock at average cost. Only people who may see costs see this. |

**Sales cards**

| Card | What it shows |
|---|---|
| **Today's sales** | Money from today's bills and the number of bills. |
| **This week** | Sales since Monday. |
| **This month** | Sales this month. If you may see costs, also the profit and margin. |
| **This financial year** | Sales since 1 April. |
| **Pending customer payments** | Money customers still have to pay, and how many customers. |

Click a card to open its report.

**Everyone or Only mine**

Above the sales cards:

- **Everyone** shows the sales of all users together (overall).
- **Only mine** shows only the bills you made yourself (individual).

Only the Owner, Manager and Accountant see this switch. Other people (for example a Billing Operator) always see only their own sales. They see the words **Your own sales only**. The stock cards are the same for everyone.

**Other parts**

- **Sales trend:** a bar chart of sales. Choose **Daily**, **Weekly** or **Monthly**.
- **Stock overview:** how many products are healthy, low or out of stock, and the stock value of each category.
- **Top-selling products:** the best sellers this month.
- **Stock alerts:** products that are low or out of stock.

**Buttons**

- **Export PDF:** downloads the whole dashboard as one PDF file.
- **New bill:** opens the billing counter.

---

## 6. Products

Menu: **Products**. Everything you buy and sell, with prices, GST, units and barcodes.

### Product list

| Option | What it does |
|---|---|
| **Search** | Finds products by any of their boxes: name, SKU, brand, model, description, category, priority order, or the whole barcode (scan it). Type several words to narrow it: "samsung s24" finds the Samsung Galaxy S24. The same search works everywhere: Products, Stock, Record stock, Stock counts, Billing and the phone. |
| **Category** | Show one category only. |
| **Status** | Active and inactive (normal), Active, Inactive, Archived, or All with archived. |
| **Sort by** | Name A–Z, Name Z–A, Price low to high, Price high to low, Recently changed, Priority order. |
| **Export** | Downloads the products you see on this page as an Excel file. |
| **Full export** | Downloads **all** products, including archived ones, as an Excel file. |
| **Print labels** | Opens the label printing screen. |
| **Import** | Add or update many products from a CSV file. |
| **Add product** | Opens a new product form. |

### Add or edit a product

**Product**

| Box | What it means |
|---|---|
| **Name** | Product name, as it should show on the bill. |
| **SKU / product code** | Leave empty and the app numbers it (P00001, P00002…). |
| **Category** | The group it belongs to. |
| **Brand** | The maker, like Samsung (optional). |
| **Model** | The model, like Galaxy S24 (optional). |
| **Priority order** | A whole number (optional). Smaller numbers come first in the product pictures: billing, Record stock and the phone. Products with no number come first (by name), then 1, 2, 3… To move a product further down, give it a bigger number. |
| **Description** | Extra details (optional). |
| **Picture** | A photo of the product (optional). Choose a file, or click **Take photo** to use the camera. |

**Price and GST**

| Box | What it means |
|---|---|
| **Selling price (₹)** | The price you sell at. |
| **MRP (₹)** | The maximum retail price printed on the packet. |
| **Minimum selling price (₹)** | The bill cannot go below this price. |
| **Purchase price (₹)** | What you pay to buy it. Only people who may see costs see this. |
| **GST rate** | 0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28 or 40 percent. |
| **HSN / SAC code** | The GST code: 4, 6 or 8 digits. |
| **Selling price includes GST** | Tick it if your selling price already has GST in it. |

**Units**

- **Base unit:** the unit you count stock in, like PCS.
- **Add a pack unit:** a bigger pack, like "BOX = 12 PCS". Give the pack price, or leave it empty to use base price × quantity.
- **Default when selling / Default when buying:** which unit comes first on the bill.

**Barcodes**

- **Add barcode:** type or scan the barcode on the packet.
- **Generate in-store code:** makes a barcode for loose items that have none.
- **Primary:** the main barcode, used on labels.

**Stock**

- **Minimum stock:** you are warned when stock falls to this.
- **Maximum stock:** the most you want to keep (optional).

**Tracking**

- **Simple: quantity only:** normal.
- **Track by batch / Track expiry dates:** keep batch numbers and expiry dates. Only if your business has these features.

**Buttons on a saved product**

- **Mark inactive / Mark active:** an inactive product is not sold, but stays in the list.
- **Archive:** hides it from lists and billing. Its history is kept. **Restore** brings it back.
- **History** tab: who changed this product, and when.

### Categories

**Products → Categories** tab. Groups for your products, like "Grocery" and inside it "Rice".

- **Add category:** give a **Name**. In **Inside**, choose a category to make it a subcategory, or leave it as a top-level category.
- A category can be made inactive. Categories are used in search, reports and on the billing screen.

### Units

**Products → Units** tab. How products are counted.

| Box | What it means |
|---|---|
| **Code** | Short code, like CTN. Cannot be changed later. |
| **Name** | Full name, like Carton. |
| **Quantities** | Whole numbers only (pieces, boxes), or up to 1, 2 or 3 decimals (kg, litres). |
| **GST UQC** | The 3-letter code for GST returns, like NOS, KGS, BOX. |

Packs like "box of 12" are set on each product, not here.

### Import products

**Products → Import** button. Add or update many products at once from a CSV file (a simple Excel-type file).

1. **Download template**: an empty file with the right columns.
2. Fill it in Excel. Save it as **CSV**.
3. **Check file**: the app checks every row. Nothing is saved yet. Problems are shown with line and column.
4. **Import**: saves the products. Nothing is saved if any row has a problem.

Tick **Update products that already exist** to change products with the same SKU.

**Columns in the file:** sku, name, brand, model, description, category, subcategory, unit, purchase_price, selling_price, min_selling_price, mrp, price_includes_tax (yes/no), gst_rate, hsn_code, min_stock_level, max_stock_level, priority_order (whole number), barcode.

### Print labels

**Products → Print labels** button. Prints price labels with barcodes.

- **Find a product**, then add it. Set how many **copies**.
- **Code:** Barcode or QR code.
- **Size:** small roll label 38 × 25 mm, roll label 50 × 25 mm, or A4 sheet with 3 × 8 labels.
- **Show the price:** tick to print the price.
- Products without a barcode get a barcode made from their SKU.
- When printing, set the printer paper size to match, margins to none and scale to 100%.

---

## 7. Inventory (stock)

Menu: **Inventory**. How much stock you have, and every change to it.

At the top there are tabs: **Stock**, **Adjustments**, **Stock counts**, **Ledger** and **Expiry**. You see only the tabs your role allows.

### Stock list

**Top cards:** Active products, Low stock, Out of stock, Stock value (at average cost).

| Option | What it does |
|---|---|
| **Warehouse** | One warehouse, or all. |
| **Search** | Name or SKU, or scan a barcode. |
| **Category** | One category only. |
| **Stock level** | All levels, Low or out of stock, Low stock, Out of stock, In stock. |
| **Sort by** | Name, Stock lowest first, Stock highest first, Value highest first. |
| **Export** / **Full export** | Download this page, or all stock, as Excel. |
| **Record stock** | Add or remove stock (see below). |

**Columns:** Product, On hand, Minimum, Level (In stock / Low / Out of stock), Avg cost and Value (only if you may see costs).

Click a product to open its **stock card**.

### Stock card

All stock details of one product.

- Stock in each **warehouse** (and batch, if used): On hand, Reserved, Available, Avg cost, Value.
- **Movements** for a period (choose **From** and **To** dates): every in and out, with **Opening** and **Closing** stock.

### Ledger (all stock movements)

**Inventory → Ledger** tab. Every stock change of every product, newest first. Movements are never changed or deleted. Filter by warehouse, movement type and dates.

**Movement types:** Opening stock, Stock in, Stock out, Sale, Sale cancelled, Damage, Expired stock, Correction, Physical count, and later Purchase, Purchase return, Sales return, Transfer.

### Stock documents (Record stock)

**Inventory → Adjustments** tab. Each time you add or remove stock by hand, the app makes a **stock document** with a number.

**Types of stock document**

| Type | When to use it |
|---|---|
| **Opening stock** | Stock you already had when you started using the app. |
| **Stock in** | Stock received without a purchase bill, like a gift or goods returned from another shop. |
| **Stock out** | Stock used or given away without a sale, like samples or own use. |
| **Damage** | Broken or spoiled stock you throw away. |
| **Expired stock** | Expired stock removed from the shelf. |
| **Correction** | Fix a mistake. A plus number adds stock; a minus number (like -5) removes it. |

**Boxes:** Type, Warehouse, Date, Reason (or Note), then products with Quantity, Unit, Cost per unit, and Batch and Expiry if used. Products show as **pictures**, like the billing counter: category buttons on top, then the **first six** products (in **priority order**) as tiles with their brand · model and stock in the chosen warehouse. Type in the search box (any product box: name, SKU, brand, model, category…, or scan a barcode) and the tiles change to the **matching products**; clear the search to see the first six again. Click **+ Add** on a tile to put it on the list (clicking the picture does nothing); the tile then says **On the list**. A barcode scanner adds the product at once. A product with no picture shows its first letters.

- Saving a document changes stock at once.
- To undo it, open it and click **Cancel document**. The stock goes back, and both stay on record.

**List options:** search by number or reason; filter by type and by status (Open, Posted, Cancelled).

### Stock count (physical count)

**Inventory → Stock counts** tab. Count what is really on the shelf, and make the app match it.

1. Click **Start a count** and choose the warehouse. You may count one **category** at a time.
2. The app makes a **count sheet** with every product and its **book quantity** (what the app thinks you have).
3. Type the **counted** quantity for each product.
4. **Show** filter: All lines, Not counted yet, Counted, With a difference.
5. **Post count:** stock now matches what you counted. The app also lists products that were sold or received while you were counting, so you can check them.
6. **Discard count:** stock does not change. The count stays on record as cancelled.

### Expiry

**Inventory → Expiry** tab. Only if your business tracks expiry dates.

Shows batches that have expired or will expire soon. **Expiring within:** Expired already, 7 days, 30 days, 60 days, 90 days or 6 months.

---

## 8. Sales & Billing (the billing counter)

Menu: **Sales & Billing**. The screen where the cashier makes bills.

> If you see "You are not assigned to any branch", ask your Owner to give you a branch in User Management, or to set **See and sell the stock of every branch** back to **From roles** for you.

### Left side: products

- **Search or scan a product (F2).**
- **Categories:** tap a category to see its products as tiles.
- Each tile shows the picture, name, **brand · model** (if the product has them), price and stock.
- Click **+ Add** on a tile to add it (clicking the picture adds nothing). Use **+** and **−** to change the quantity.
- A product with no stock shows **Out of stock**.

### Right side: the bill

For each item: quantity, **Unit**, **Price**, **Discount %**, and **Batch** (if used; "Automatic" sells the earliest expiry first).

| Option | What it does |
|---|---|
| **Customer (F4)** | Choose a saved customer, or add a **New customer** (Name, Phone, GSTIN for a business). Leave empty for a walk-in customer. |
| **Overall discount** | A discount on the whole bill, in **Rupees** or **Percent** (0–100%). |
| **Round off** | Makes the total a whole rupee (if switched on in settings). |
| **Name on the bill (optional)** | For a walk-in customer. |
| **Mobile / WhatsApp (optional)** | The bill is sent to this number on WhatsApp. |
| **E-mail for the bill (optional)** | The bill is sent to this e-mail. |

A discount above the limit in settings needs a manager. The price cannot go below the product's minimum selling price.

### Payment

- **UPI** is first. It shows a **QR code** with the amount still to pay. The customer scans it with any UPI app. **Check that the money has arrived on your phone or soundbox before saving.**
- **Cash:** type the notes given; the app shows the **change to return**.
- **Other payment options:** card, bank transfer and others. Some need a **reference number**.
- If you enter no payment, the bill is saved as **paid in cash**.
- With a saved customer:
  - Money not paid now goes **on credit** (up to their credit limit).
  - Extra money is **kept as advance**.
  - Their old advance can be used on this bill.

### Print and save

- **Print on:** Receipt printer (80 mm) or A4 paper.
- **Save & print (F12):** saves the bill and prints it.

After saving, you can send the bill again on **WhatsApp** or by **E-mail**.

### Keyboard shortcuts

| Key | What it does |
|---|---|
| **F2** | Search or scan a product |
| **Enter** | Add the product |
| **+ / −** | More or less quantity |
| **F4** | Choose a customer |
| **F6** | Overall discount |
| **F8** | Go to payment |
| **F12** | Save and print |
| **Esc** | Clear the bill |

---

## 9. Invoices & Payments

Menu: **Invoices & Payments**. At the top there are tabs: **Invoices**, **Payments** and **Customers**.

### Invoices list

Every bill ever made. Bills are never edited.

| Option | What it does |
|---|---|
| **Search** | Invoice number, customer name or phone. |
| **Status** | All invoices, Issued, Cancelled. |
| **Payment** | Any, Money due, Paid, Part paid, Unpaid. |
| **From / To** | Dates. |

**Columns:** Invoice, Date, Customer, Items, Total, Due, Status.

### One invoice

Shows the bill: items, rate, discount, taxable value, CGST/SGST or IGST, round off, total, and the payments received.

| Button | What it does |
|---|---|
| **Receipt** / **A4** | Print the bill on a receipt printer or A4 paper. |
| **WhatsApp** | Send the bill to the customer's WhatsApp. |
| **Email** | Send the bill by e-mail from your business mailbox. |
| **Receive payment** | Take money for an unpaid bill. |
| **Cancel invoice** | Cancel the bill. Give a **Reason**. The stock comes back. The bill keeps its number and stays on record as cancelled. If money was paid, choose **Pay back by** (or "As received" to refund each payment the way it came). |

### Payments list

**Invoices & Payments → Payments** tab. Every payment received at the counter or later, and every refund. **Columns:** Receipt, When, Customer, Method, Applied to, Amount. Refunds show in red with a minus sign.

---

## 10. Customers

Menu: **Customers**. Your customer accounts: what each one owes or has paid in advance. Customers are never deleted; they are made inactive.

### Customer list

Search by name, phone, code or GSTIN. **Status:** Active, Inactive, All. **Columns:** Customer, Phone, Type, Credit limit, Balance.

### Add or edit a customer

| Box | What it means |
|---|---|
| **Name** | Customer name. |
| **Phone** | Mobile number (also used for WhatsApp). |
| **GSTIN** | For a business customer. It sets their state by itself. |
| **State (place of supply)** | Decides CGST+SGST or IGST. "Same as the shop" for local customers. |
| **Code** | Your own short code (optional). |
| **Email**, **Address**, **City**, **PIN code** | Contact details. |
| **Credit limit, ₹** | The most they can owe. Empty means **cash only**. Only a manager can change it. |
| **Opening balance, ₹** | What they owed from before you started the app. Use a minus number for an advance. **Cannot be changed later.** |

### Customer account

- **Account** tab: every bill and payment with **Debit** (they owe), **Credit** (they paid) and the running balance.
- **Receive payment:** money is applied to their **oldest unpaid bills first**. Extra money stays as advance. You can send the receipt on WhatsApp.
- **Remind on WhatsApp:** sends a polite reminder of the amount due.

---

## 11. Reports

Menu: **Reports**. Figures from your bills and stock, for the branches you work in. You see only the reports your role allows.

### Options on every report

| Option | What it does |
|---|---|
| **From / To** | The dates. Quick choices: Today, This month, Last month, This financial year. |
| **Look back** | For fast, slow and dead stock: how many days to look at. |
| **Warehouse** | One warehouse, or all your warehouses. |
| **Category** | One category only. |
| **Search products** | Product, SKU or barcode. |
| **Customer** | For the customer ledger. |
| **Everyone / Only mine** | For sales, payment, customer outstanding and GST reports. **Everyone** = the sales of all users. **Only mine** = only the bills you made. Only the Owner, Manager and Accountant see this. Other people see **Your own sales only**. |
| **Rows per page** | 100, 500 or 1,000 rows. |
| **Excel / Word / PDF** | Download the **whole report** with your filters. Needs the Advanced Reports feature and the export permission. |
| **Print** | Print the report. |

Each report shows a **Summary** with the main figures, the table, a **Total** row, and notes that explain the numbers.

### Sales reports

| Report | What it shows | Columns |
|---|---|---|
| **Daily sales** | Bills, tax and money for each day. | Date, Bills, Cancelled, Discount, Taxable value, GST, Bill total, Unpaid; and Cost, Gross profit, Margin if you may see costs. |
| **Weekly sales** | Sales for each week, Monday to Sunday. | Same as daily. |
| **Monthly sales** | Sales for each month. | Same as daily. |
| **Yearly sales** | Sales for each financial year (April to March). | Same as daily. |
| **Product-wise sales** | How much of each product was sold. | Product, SKU, Category, Unit, Quantity sold, Bills, Taxable value, GST, Sales; and Cost, Gross profit, Margin if you may see costs. |
| **Payment collection** | Money received and refunded, by payment method. | Date, Receipt, Type, Customer, Bill, Method, Reference, Amount. |

Good to know:
- Cancelled bills are not counted in the amounts, but their number is shown.
- **Gross profit** = taxable value − cost of goods sold. GST is not income.
- Refunds are shown as minus amounts.

### Customer reports

| Report | What it shows | Columns |
|---|---|---|
| **Customer outstanding** | Unpaid bills of each customer, by how old they are. | Customer, Phone, Unpaid bills, Oldest bill, 0–30 days, 31–60 days, 61–90 days, Over 90 days, Total due, Credit limit. |
| **Customer ledger** | One customer's account. Choose the customer first. | Date, Entry, Reference, Details, Debit (owed), Credit (paid), Balance. |

In the ledger, a plus balance is what the customer owes. A minus balance is money you hold for them.

### Stock reports

| Report | What it shows | Columns |
|---|---|---|
| **Stock availability** | Stock of each product. | Product, SKU, Category, Unit, On hand, Reserved, Available, Minimum level, Status. |
| **Low stock** | Products out of stock or at or below their minimum. | Same, plus **To reach minimum** (how many to buy). |
| **Stock movement** | Stock at the start, what came in, what went out, and stock at the end, for a period. | Product, SKU, Category, Unit, Opening, Stock in, Stock out, Sold, Closing. |
| **Inventory valuation** | What your stock is worth. Needs the cost permission. | Product, SKU, Category, Unit, On hand, Average cost, Stock value, Share of value. |

Closing = opening + in − out − sold. Stock value is without GST.

### Performance reports (Advanced Reports)

| Report | What it shows |
|---|---|
| **Fast-moving products** | Products that sell the most each day. Shows Sold, Per day, Bills, Sales, Available, and **Days of stock** (how many days your stock will last). |
| **Slow-moving products** | Products that sell, but slowly. |
| **Dead stock** | Products in stock with **no sale** in the chosen days. Shows Available, Last sold, Days since, and Stock value if you may see costs. |

Look back: 30 days for fast and slow moving, 90 days for dead stock. You can change it.

### Tax report

| Report | What it shows | Columns |
|---|---|---|
| **GST summary** | Taxable value and GST by rate, B2B and B2C, to help with GST returns. | GST rate, Type, Bills, Taxable value, CGST, SGST, IGST, Total GST, Invoice value. |

B2B means the bill has the customer's GSTIN. **Check the figures with your accountant before filing GSTR-1 or GSTR-3B.**

> Purchase, supplier, expense and profit-and-loss reports will come with the Purchases and Finance parts of the app.

---

## 12. Notifications

- The **bell** at the top shows new messages. The number is how many are unread.
- Menu **Notifications** shows them all. **Show:** All, or Unread only.

You may get:
- New bills (owners, managers and accountants of the branch). Cashiers are not told about each other's bills.
- Bills cancelled.
- Payments received from customers.
- Low stock and out of stock.
- The daily sales summary (owners and managers).

What is sent is chosen in **Business Settings → Notifications**.

---

## 13. User Management

Menu: **User Management**. The people who can sign in to your business.

### Users list

Search by name, user name or email. **Status:** All users, Active, Inactive. A user may also show **Locked** (too many wrong passwords) or **Temporary password** (has not chosen their own yet). **Columns:** Name, User name, Roles, Last sign-in.

### Add user

Give Full name, User name, Email, Mobile, a **temporary password**, the **Role** and the **Branches**. The person signs in with the temporary password and must choose their own.

### Roles

| Role | What it is for |
|---|---|
| **Owner** | Everything, including users, settings and the audit log. |
| **Manager** | Daily work. Not users, settings or the audit log. |
| **Inventory Manager** | Products and stock. |
| **Billing Operator** | The billing counter: bills, payments, label printing. Reports of their own sales. |
| **Accountant** | Payments, money due, financial and GST reports. |
| **Staff** | Basic billing and product lookup. Reports of their own sales. |

These six are **built-in**: they cannot be changed or deleted, but you can **Copy** them.

### Your own roles

Menu: **Roles**. The list shows every role, whether it is **Built-in** or **Your role**, how many **Users** have it and how many **Permissions** it gives.

| Button | What it does |
|---|---|
| **New role** | Make a role: a name, what it is for, and for each department **No access**, **View only** or **Full access**. **Choose exactly** shows each permission to tick. |
| **Copy** | A new role that starts with the permissions of this one. |
| **Edit** | Change your own role. Everyone with it gets the change at once. |
| **Delete** | Only when no user has the role. The audit log keeps its history. |

- **Departments** are the parts of the app: General, Products, Inventory, Sales, Purchasing, GST, Finance, Branches, Reports, System and Mobile. Only the parts your business uses are shown.
- You cannot give a role more than you may do yourself.
- A part the app owner turns off keeps its settings in the role. Nothing is lost.
- Making, changing and deleting roles is written in the audit log.

### Shared stock and own sales

Two permissions decide what a person sees. You find them on the **Roles & permissions** tab of a user.

| Permission | When it is on | When it is off (Deny) |
|---|---|---|
| **See and sell the stock of every branch** (`inventory.all_branches`) | The person sees and sells **all** the stock of the business. All users share the same stock. You do not need to tick branches. | The person sees and sells only the stock of the branches ticked on the **Branches** tab. |
| **See the sales of all users** (`reports.all_users`) | Reports and the dashboard can show **Everyone** or **Only mine**. | The person sees only the bills they made themselves. |

- **See and sell the stock of every branch** is **on for every role** at the start. To keep one person to their own branch, set it to **Deny** for that person, then tick their branch on the **Branches** tab.
- **See the sales of all users** is on for the Owner, Manager and Accountant at the start.
- Owners and Managers always see every branch.

### One user

| Tab or button | What it does |
|---|---|
| **Profile** | Name, email, mobile, profile picture, default branch. |
| **Roles & permissions** | Change the role. **Permission exceptions:** allow or deny one permission for this person only. Features your business has turned off are not shown; exceptions already set for them are kept and work again when the feature is turned on. |
| **Branches** | The branches this person works in. |
| **Sessions** | Where they are signed in. **Sign out** one device, or **Sign out everywhere**. |
| **Sign-in history** | Every sign-in attempt: when, result, web or mobile, address. |
| **Reset password** | Gives a new temporary password. Their open sessions end. |
| **Unlock** | Unlocks an account after too many wrong passwords. |
| **Deactivate / Activate** | Stop or allow sign-in. Nothing is deleted. |

You cannot change your own role or status. Another administrator must do it.

---

## 14. Audit Logs

Menu: **Audit Logs**. Who changed what, and when. Entries cannot be edited or deleted.

Filter by **From / To** dates, **Action** (for example user.created) and **Record type** (for example user). Open an entry to see **Before** and **After**.

---

## 15. Business Settings

Menu: **Business Settings**. Your business details and rules.

| Section | What you can set |
|---|---|
| **Business logo** | A picture shown in the menu for everyone. JPEG, PNG or WebP, up to 2 MB. Square looks best. You can also click **Take photo**. |
| **Business details** | Business name, legal name, address, city, PIN code, phone, email, the month your financial year starts (April for most), currency and time zone. |
| **GST registration** | GST scheme (Not registered, Regular, Composition), GSTIN, State, PAN. A registered business gives tax invoices; others give bills of supply. |
| **Inventory** | **Allow stock below zero**: when off, a sale larger than the stock is refused. |
| **Billing** | **Round bills to the rupee**; **Let every cashier change prices**; **Discount allowed without a manager, %**; **UPI ID for payments** (for the QR code, like yourshop@okhdfcbank); **Name shown in UPI apps**; **Closing line of WhatsApp messages**. |
| **Notifications** | Choose what the bell shows: new bill, bill cancelled, payment received, low stock, daily summary. Send every bill and receipt to the customer on WhatsApp. **Send the daily summary at** a time you choose. |
| **E-mail** | The mailbox bills are sent from: SMTP server, port, security, user name, password, from e-mail, from name. **Send a test e-mail** to check it. For Gmail, use an "app password". |
| **WhatsApp** | Connect your WhatsApp Business number (Meta): Phone number ID, permanent access token, message templates (bill, receipt, due reminder) and language. **Send a test message** to check it. |
| **Offline billing on phones** | **Allow offline sales when the server has less stock**: on, the sale is saved and stock goes below zero (you are told); off, a manager must decide. **Phone PIN works for (hours)**: how long a phone can open with the PIN without internet (1 to 720, normally 72). |

---

## 16. My account

Click your name at the bottom left.

| Section | What it does |
|---|---|
| **Profile picture** | Add or change your photo: **Upload / Change** picks a file, **Take photo** uses the camera. |
| **Language** | English, తెలుగు (Telugu) or हिन्दी (Hindi). For you only, saved for your user, so the website and the phone show the same language. The same box is at the top of every page and on the sign-in page. Screens that are not translated yet show English. |
| **Password** | Change your password. You are signed out on your other devices. |
| **Two-factor sign-in** | A **switch** turns it on or off. **On:** a code from an authenticator app on your phone is asked at every sign-in, and **Backup codes** and **Move to a new phone** show below. **Off:** those are hidden; switching on shows the set-up. Turning off asks your password and a code. Business users: only if your business has this feature. The Super Admin can turn it on or off; when it is off, the Super Admin dashboard reminds you. |
| **Backup codes** | When two-factor is on: shows how many of the 10 one-time codes are left. **Make backup codes** asks your password and shows 10 new codes once, with **Copy**, **Download** and **Print**. Old codes stop working. |
| **Move to a new phone** | When two-factor is on: asks your password, shows a **New setup key** for the new phone, then the code from the new phone. The old phone works until you finish; after that it stops, and your other devices are signed out. |
| **Theme** | The colours of the app: Classic Blue, Emerald, Midnight (dark). **More options:** Saffron, Royal Purple, Graphite (dark). It is saved on this computer. |
| **Where you are signed in** | Your devices. Sign out a device you do not use or do not know. |

---

## 17. Lists, pages and export

At the bottom of every list:

- **"Showing 26–50 of 230 records · page 2 of 10"** tells you where you are.
- **Rows per page:** 10, 25, 50 or 100.
- Buttons: **first page**, **previous**, page numbers, **next**, **last page**.

**Export buttons**

| Where | Buttons | What you get |
|---|---|---|
| Products, Inventory | **Export** | Excel file of the rows you see on this page, with your filters. |
| Products, Inventory | **Full export** | Excel file of **all** data, without filters. |
| Every report | **Excel**, **Word**, **PDF** | The whole report with your filters. |
| Dashboard | **Export PDF** | The whole dashboard as a PDF. |

Every export is recorded in the audit log. Cost columns are only in the file if you may see costs.

---

## 18. Super Admin screens

Only for the platform owner (Super Admin). The Super Admin cannot see any business's bills or stock.

Menu: **Dashboard**, **Businesses**, **Plans**, **Features**, **System**, **Platform audit**.

### Dashboard

Opens first after sign-in.

| Part | What it shows |
|---|---|
| **Businesses** | All businesses, and how many are new in the last 30 days. |
| **Waiting for approval** | New sign-ups to approve. Click to see the list. |
| **Active / Suspended** | How many of each. Click to see the list. |
| **Business users** | All users of all businesses, and how many are active. |
| **Signed in today** | Users who signed in today, and in the last 7 days. |
| **Plans** | Click to open the Plans page. |
| **Waiting for approval** list | Click a name to open the business. |
| **Newest businesses** | The 5 newest. |
| **Businesses on each plan** | How many businesses use each plan. |
| **New business** / **New plan** | Buttons at the top right. They open the same forms as on the Businesses and Plans pages. |

### Businesses

Every business on the platform.

- **Search** by name or code. **Status:** Waiting for approval, Active, Suspended, Deactivated.
- **New business:** legal name, business name, business code, logo (optional), **default plan**, and the owner account with a temporary password.

### One business

| Tab or button | What it does |
|---|---|
| **Profile** | Business details and logo. |
| **Usage** | Only numbers: users, branches, warehouses, products, customers, bills (and bills in the last 30 days), phones in use, pictures and the space they use, features on, last sign-in and last activity. You never see bills, customers or prices. |
| **Users** | The business's users. |
| **Features** | Switch each feature on or off. Switching off keeps the old data. |
| **Apply a plan** | Set all switches to match a plan: **Basic** (billing with stock), **Standard** (billing, stock, purchases and money), **Complete** (everything). |
| **Change history** | Every switch change, newest first. |
| **Audit** | What happened in this business account. |
| **Approve / Reject** | For a new registration. |
| **Suspend** | Blocks sign-in until reactivated. No data is removed. |
| **Reactivate** | Users can work again. |
| **Deactivate** | Final. Users can never sign in again. Records are kept. |

### Plans

A plan is a set of features. The **Default** plan is given to new sign-ups.

| Button or box | What it does |
|---|---|
| **New plan** | Make a plan. |
| **Edit** | Change a plan's name, description, features, or make it the default. |
| **Code** | Short name in capitals, for example GOLD. Only for a new plan. It cannot be changed later. |
| **Features** | Tick the features. Ticking one also ticks the features it needs. Unticking one also unticks the features that need it. **Product Management** is always on. |
| **Make this the default plan** | New sign-ups get this plan. One plan is always the default. |

Changing a plan does not change businesses already on it. Open the business → **Features** → **Apply a plan** to update it.

### Features

Every feature of the app: its area, what it **needs**, and which **plans** have it. You cannot change this list.

### System

| Part | What it shows |
|---|---|
| **Server** | App version, how it runs, when it started, server time. |
| **Database** | **Working** or **Not answering**, the PostgreSQL version and the size. |
| **Messages** | E-mails and WhatsApp messages waiting to go, and those not sent in the last 7 days, for all businesses. **Platform mailbox**: set up or not (used only for your own password-reset codes). |
| **Pictures and files** | How many files and how much space they use. |
| **Check again** | Loads the newest numbers. |

### Platform audit

Actions by Super Admins across all businesses.

---

## 19. The mobile app

The app for Android phones. It uses the **same account and the same data** as the web app. It needs the **internet**, except for billing (see *Without internet* below).

### Who can use it

- Your business needs the **Mobile Application** feature. It is in the **Standard** and **Complete** plans.
- Your role must allow it. **Owner, Manager, Inventory Manager, Billing Operator** and **Staff** can use it. **Accountant** cannot.
- The **Super Admin** can use the app too. See *Super Admin on the phone* below.
- The Owner can stop one person: **User Management** → the user → **Permission exceptions** → **Deny** next to *Sign in to the mobile app*.

If the mobile app is switched off for you, the app signs you out and shows: *"You are not allowed to use the mobile app. Ask your Owner to switch it on for you."*

### Signing in

| Box | What to type |
|---|---|
| **User name or email** | The same as on the web. |
| **Password** | The same as on the web. Tap **Show** to see what you typed, **Hide** to hide it. PIN boxes have **Show** too. |
| **Code from your authenticator app** | Only if you turned on two-factor sign-in. |
| **Lost your phone? Use a backup code** | Shown with the code box. Type one of your saved backup codes instead. |
| **Forgot password?** | The same steps as on the web: your user name or e-mail, then the 6-digit code from the e-mail and a new password. |

The app stays signed in, so you do not type your password every day. Use **More → Sign out** on a shared phone.

### The tabs at the bottom

You see only the tabs your role allows.

| Tab | What it shows |
|---|---|
| **Home** | The dashboard: today's, this week's and this month's sales, what customers owe, low and out of stock, stock alerts and best sellers. Owner, Manager and Accountant can choose **Everyone** or **Only mine**. Pull down to refresh. |
| **Bill** | Make a bill. |
| **Stock** | Products and how much stock you have. |
| **Customers** | Customers and what they owe. |
| **More** | Your name, recent bills, sign out. |

### Bill tab

| Option | What it does |
|---|---|
| **Product pictures** | The same as the web counter: a picture of each product with its name, price and stock. Tap **+ Add** under it to put it on the bill (tapping the picture does nothing, so you do not add items by mistake). A product with no picture shows its first letters on a colour. |
| **Categories** | The buttons above the pictures (**All**, then each category with how many products). Tap one to see only that category. |
| **Search** | Type a name or SKU (2 letters or more). The pictures show what matches. **✕** clears it. |
| **Scan** | Opens the camera. Point it at the barcode; the product is added by itself. |
| **−** / **+** | Under the picture, after you add it: one less / one more. You can also type the quantity. At zero the item is removed. |
| **View bill** | The blue bar at the bottom: how many items and the total. Tap it to see the bill, choose the customer, give a discount and take payment. |
| **Clear** | On the bill: removes everything from the bill. |
| **Customer** | Empty means a walk-in customer. Type a **Name** and **Mobile / WhatsApp** to send the bill. Or tap **Choose a saved customer**. |
| **New customer** | In *Choose customer*: add a customer with name and mobile. |
| **Overall discount (₹)** | Amount off the whole bill. |
| **Take payment** | On the bill: opens the payment screen. |
| **+ Add more products** | On the bill: goes back to the pictures. |

If your business has more than one warehouse, choose it at the top.

### Payment screen

| Option | What it does |
|---|---|
| **UPI** | Shows a **QR code** with the amount. The customer scans it. Check the money arrived before you save. |
| **Cash** | Type the **cash given**. The app shows **Give back** (the change). |
| **Card/Bank** | Choose the method and type the **reference** number. |
| **Split** | Part in one way, part in another, for example part cash and part UPI. |
| **Credit** | Only for a saved customer: the rest goes on their account, up to their credit limit. |
| **Save bill** | Saves the bill. The stock goes down at once. |

The same rules as the web apply: a walk-in customer pays the full bill, and credit is allowed only up to the credit limit.

### After saving: the bill screen

| Option | What it does |
|---|---|
| **Send on WhatsApp** | Sends the bill from your business WhatsApp number (when WhatsApp is connected). |
| **Open WhatsApp** | When WhatsApp is not connected: opens WhatsApp on the phone with the message ready. You press Send. |
| **Send by e-mail** | Sends the bill by e-mail (when e-mail is set up). |
| **New bill** | Starts the next bill. |

### Stock tab

| Option | What it does |
|---|---|
| **Search** / **Scan** | Find a product by any of its boxes (name, SKU, brand, model, category…) or scan its barcode. |
| **All** / **Low or out** / **Out of stock** | Which products to show. |
| The list | Each product shows its **picture** (or its first letters), name, **brand · model**, SKU and how much is available. |
| **+ Add product** | Opens **Add product** (you need permission to manage products). |
| **Record stock** | Opens **Record stock** (you need permission for at least one kind of stock change). |
| Tap a product | A big picture, brand, model, category, priority order, price, MRP, GST, barcode, units, description, and the stock in each warehouse. A **Record stock** button there starts the list with this product. |

#### Add product (phone)

This needs the internet.

1. On the **Stock** tab, tap **+ Add product**.
2. **Picture:** tap **Take photo** to use the camera, or **Choose photo** to pick one from the phone. Move the square to the part you want and tap OK. The app makes the picture smaller before sending it.
3. Type the **Name**. **SKU** is optional: leave it empty and the app makes one.
4. Type **Brand** and **Model** if you like. Tap a **Category** and a **Unit**.
5. Type the **Selling price**. MRP and purchase price are optional. Tap the **GST rate**, and choose **Price includes GST** or **GST added on top**.
6. Optional: type or **Scan** the **Barcode**, the **Priority order**, the **Minimum stock** and a **Description**.
7. Tap **Save product**. The app asks **Record its stock now?** Tap **Record stock** to add its stock, or **Later**.

More units, batches and serial numbers are set on the website.

#### Record stock (phone)

This needs the internet.

1. On the **Stock** tab, tap **Record stock** (or open a product and tap **Record stock**).
2. Tap the kind: **Stock in** is chosen first. Others are Stock out, Damage, Expired, Correction and Opening stock. You see only the kinds your role allows.
3. If you have more than one warehouse, tap the warehouse.
4. The first six products show as pictures. Type in the search box to see the matching products, or tap **Scan** to scan a barcode.
5. Tap **+ Add** on a product. It goes on the list below.
6. On the list, type the **Quantity**, or use **−** and **+**. Stock in can also have a **Cost per unit**. A product with batches asks for the **Batch number** (and the expiry date for stock in).
7. Stock out, Damage, Expired and Correction need a **Reason**. Stock in can have a note.
8. Tap **Save**. The app shows the number it was saved as, and the list is empty again for the next one.

The date is today. To record stock for another date, use the website.

### Customers tab

| Option | What it does |
|---|---|
| **All** / **Owe money** | All customers, or only those with money due. |
| Tap a customer | Balance, credit limit, credit left, and the latest 20 entries of their account. |
| **Receive payment** | Type the amount, choose how they paid, tap **Save receipt**. It pays their oldest bills first. |
| **Send receipt on WhatsApp** | Sends the receipt after a payment. |
| **Remind on WhatsApp** | A polite message about the money due. |

### Without internet (offline billing)

The phone can make bills when there is **no internet**. The bills are kept on the phone. They go to the server **by themselves** when the internet comes back.

**Who can use it**

- Your business needs the **Offline Billing** feature (the Super Admin switches it on).
- Your role must allow *Bill offline on the mobile app*. **Owner, Manager** and **Billing Operator** have it.

**Before the first time:** open the app once **with internet**. The app saves the products, prices, stock and customers on the phone. After that you can bill without internet.

**What works without internet**

| Works | Needs internet |
|---|---|
| Make a bill (cash, UPI, card, split, credit) | Cancel a bill |
| Find products by name, SKU or barcode | Products with serial numbers |
| Choose a saved customer | Reports and the dashboard |
| Add a new customer (name and mobile) | Stock changes |
| Receive money from a customer | Signing in with your password |

**Bill numbers.** Each phone has its own bill numbers, like **M01/26-27/0042**. *M01* is the phone. *26-27* is the financial year. *0042* is the bill. Bills made on the web keep their own numbers.

**The sign at the top**

| Sign | What it means |
|---|---|
| *(nothing)* | Everything is sent. |
| **Offline · 3** | No internet. 3 things wait on the phone. |
| **3 to send** | Internet is back. 3 things are being sent. |
| **2 to check** | A manager must look at 2 things, or 2 were not accepted. Tap the sign to see them. |

When the sign says **Offline**, the screens do not show a red "cannot connect" message. They show what the phone already has. Pull down to refresh when the internet is back.

**More → Sync and offline billing**

| Option | What it does |
|---|---|
| **Internet** | Connected or not. |
| **This phone's bill series** | The phone's code, like M01. |
| **Products saved on the phone** | How many products the phone can bill without internet. |
| **Last download** | When the phone last got the products and prices. |
| **Waiting to send** | Bills, payments and customers not yet sent. |
| **Sync now** | Sends and downloads now. It also happens by itself every 2 minutes. |
| **Open the app without internet** | Set a **PIN** of 4 to 6 numbers. Turn on **fingerprint or face** if you want. |
| **Made on this phone** | Every bill, payment and customer made without internet, and what happened to it. |

**What happened to a bill**

| Word | What it means |
|---|---|
| **Waiting to send** | Still on the phone. |
| **Sent** | On the server. It is a normal bill now. |
| **Manager to check** | The server needs a manager's decision. For example, the server had less stock, or the customer's credit limit is used up. |
| **Accepted by manager** | A manager said yes. The bill is saved. |
| **Refused by manager** | A manager said no. Nothing is saved. Read the manager's note. |
| **Not accepted** | Something was wrong, for example a wrong date. Read the reason. |

**Opening the app without internet.** If there is no internet when you open the app, type your **PIN** (or use your fingerprint). This works for **72 hours** after you last signed in with internet. The Owner can change the hours. After **5 wrong PINs** the app signs you out. Bills waiting on the phone are **never** lost.

**Signing out.** Bills that are not sent stay on the phone. They are sent when **you** sign in again on this phone.

### More tab

At the top: your picture (tap it to change it), your name and the business. Then quick buttons, and short lists.

| Option | What it does |
|---|---|
| **Recent bills** (quick button) | Find a bill, see it again, send it again. |
| **Categories** (quick button) | Groups of products, the tabs of the billing screen. |
| **Sync** (quick button) | Shows how many bills wait to be sent. |
| **Language** | Tap English, తెలుగు or हिन्दी. It changes at once. |
| **Dark mode** | A switch: dark colours on or off, at once. |
| **Style and colours** | The style (Flat, Soft, Glass, Liquid glass, Bento), Same as phone / Light / Dark, the colour and bigger text. The website has the same five styles on **My account** → **Style**. |
| **Sync and offline billing** | Bills made without internet, and your PIN. See above. |
| **Switch** | Go to another sign-in page on this phone (the choices open from the bottom). |
| **Business code** | Tap to copy it. |
| **Refresh my access** | Loads your role again after the Owner changed it. |
| **Sign out** | Ends the session on this phone. |

### On the web: Offline sync

Menu: **Offline sync**. For the **Owner** and **Managers**, when the business has **Offline Billing**.

**Sync problems tab.** Bills, payments and customers made without internet that the server could not save by itself.

| Option | What it does |
|---|---|
| **Needs decision** / **Decided** / **Not valid** / **All** | Which ones to show. |
| Tap the description | Opens it: what the phone sent, the problem, and the buttons. |
| **Accept and post** | Saves it anyway. For example: stock goes below zero, the customer owes more than the credit limit, or the bill gets the next web bill number. |
| **Refuse** | Saves nothing. The phone user sees your note. |
| **Note for the phone user** | Why you decided. It is shown on the phone and kept in the audit log. |

**Phones tab** (Owner only). Every phone that bills without internet.

| Column or option | What it means |
|---|---|
| **Phone** | The phone's model and who added it. |
| **Bill series** | The phone's code, like M01. |
| **Last used by** / **Last sync** | The last person, and the last time it sent or downloaded. |
| **Offline bills** | How many bills it made without internet. |
| **Waiting** | How many need your decision. |
| **Switch off** | For a lost or changed phone. It cannot bill without internet any more. Bills it made before still come to you. This cannot be undone. |

### Super Admin on the phone

Sign in on the phone with your user name and password. If two-factor sign-in is on, also type the **code from your authenticator app** (or a backup code). The phone does not keep you signed in for long: if you do not open it for 7 days you sign in again, and always after 30 days. There is no PIN and no work without internet for the Super Admin.

| Tab or screen | What it does |
|---|---|
| **Home** | **+ New business** and **+ New plan** at the top, then the platform dashboard: businesses (waiting, active, suspended), users, who signed in today, waiting and newest businesses, businesses on each plan. |
| **Businesses** | All businesses. **Search** by name or code. Choose **All, Waiting, Active, Suspended, Closed**. Tap one to open it. **+ New business**: the same boxes as on the website (legal name, business name, business code, plan, logo from the camera or the gallery, and the owner account with a temporary password). |
| **One business** | **Approve / Reject**, **Suspend**, **Reactivate**, **Close for good** (with a reason), its **Usage** (numbers only) and contact details. |
| **Features** | A switch for each feature. If a feature needs others, or others need it, the app asks first. **Plan**: choose a plan, then **Apply plan**. |
| **Users** | The business's users. Tap one to set a **temporary password**. |
| **More → Plans** | The plans and their features. **+ New plan** and **Edit plan**: code (new plan only), name, description, default plan, and a switch for each feature. Switching one on also switches on what it needs. |
| **More → System** | Server, database, messages, pictures. |

Changing the business profile and logo later, and the audit log, are only on the website.

### Only on the web app

Reports, stock counts, cancelling bills, settings, users and the audit log. Use a computer for these.

---

## 20. Menus that are coming later

You may see these menus, but they are not built yet. Clicking them shows "not built yet".

| Menu | What it will do |
|---|---|
| **Purchases** | Purchase orders, goods received, purchase bills and supplier payments. |
| **Suppliers** | Your suppliers and what you owe them. |
| **Finance** | Cash and bank accounts, cash drawer, expenses, profit and loss. |
| **Branches & Warehouses** | Add branches and warehouses, and move stock between them. |

---

## 21. Messages you may see

| Message | What it means | What to do |
|---|---|---|
| "This feature is not enabled for your business" | Your business does not have this feature. | Ask the Super Admin. |
| "You do not have permission to do this" | Your role does not allow it. | Ask your Owner. |
| "Too many failed attempts. Try again in 15 minutes." | Too many wrong passwords. Your account is locked. | Wait 15 minutes, or ask your Owner to unlock it. |
| "This business account is not active" | The business is waiting for approval or is suspended. | Contact support. |
| "Change your password before continuing" | You signed in with a temporary password. | Choose a new password. |
| "Not enough stock: … available, … needed" | The sale is bigger than the stock, and stock below zero is not allowed. | Check the stock, or record the stock first. |
| "Someone else changed this… Reload the page" | Two people changed the same record. | Reload the page and try again. |
| "A walk-in sale must be paid in full" | A bill without a customer cannot be on credit. | Take full payment, or choose a customer. |
| "The code is wrong or has expired" | The code is not right, is older than 15 minutes, or was already used. | Tap **Send the code again** and use the newest code. |
| "You are not allowed to use the mobile app" | The mobile app is off for your business or for you. | Ask your Owner, or the Super Admin. |
| "No internet: the bill is saved on this phone" | There is no internet. The bill is kept on the phone. | Nothing. It is sent by itself later. |
| "No internet, and this phone is not set up for offline billing" | The phone has no saved products, or offline billing is off. | Connect to the internet once. Ask your Owner to switch on Offline Billing. |
| "This phone was switched off for offline billing" | The Owner switched off this phone (for example, it was lost). | Use the internet, or ask your Owner. |
| "Too many wrong PINs" | 5 wrong PINs. | Sign in with your password when you have internet. |
