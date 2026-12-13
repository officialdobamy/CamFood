# CamFood

Dinner pre-orders for students. Students order tomorrow's dinner on `index.html` (no login) until 7 PM; the seller posts the menu and handles pickup on `admin.html`.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Student order page: menu slider, order form, live total, receipt |
| `privacy.html` | Privacy notice for students (PDPA 2010) |
| `poster.html` | Printable A4 poster with a QR code to the order page (links to the site it is opened from) |
| `admin.html` | Seller control panel: menu form, cooking count per pickup slot, orders with picked up / paid / cancelled ticks, CSV download, your WhatsApp number, slide photos |
| `assets/` | Slide photos used when none is uploaded |
| `supabase/functions/create-order/` | The order function: checks the order, closes at 7 PM, prices it from the saved menu, saves it |
| `supabase/migrations/` | Database changes |

## How a day works

1. The seller opens `admin.html`, picks the pickup day (Tomorrow by default) and saves the menu: name, what's inside, price per bungkus, optional bundle deal (e.g. 2 for RM 5), pickup place, optional portion limit.
2. Students open `index.html`, which shows tomorrow's menu and pickup place, and order until 7 PM Malaysia time. Pickup slots: 7.00, 7.30, 8.00, 8.30 PM. Payment is cash at pickup.
3. On pickup day the seller sets the day to Today, cooks from the cooking count, and ticks each order as picked up and paid. Cancels come by WhatsApp and are ticked as cancelled.

## Rules the server enforces

- Phone: Malaysian mobile after +60 (9 or 10 digits starting with 1, so 011 numbers work). `012-345 6789` and `+60 11 2345 6789` are both accepted.
- 1 to 20 bungkus per order, at most 3 orders per phone per day, and the day's portion limit if one is set.
- The price always comes from the saved menu, never from the browser.

Backend: Supabase project `toplumdcspunpiwgqwdp` (tables `menus`, `orders`, `site_settings`, `admins`).
