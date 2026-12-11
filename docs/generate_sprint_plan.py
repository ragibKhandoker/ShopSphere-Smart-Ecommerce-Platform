"""Generates docs/ShopSphere_Sprint_Plan.pdf — run: python docs/generate_sprint_plan.py

5 sprints x 5 members x 5 features = 125 features, modelled on the BookStoreBD plan
and adapted to ShopSphere (multi-vendor MERN store: customer / seller / admin).
Status reflects the codebase on 2026-12-10.
"""
from collections import Counter
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

OUT = Path(__file__).with_name("ShopSphere_Sprint_Plan.pdf")

VIOLET = colors.HexColor("#5B3DF5")
ORANGE = colors.HexColor("#F97316")
INK = colors.HexColor("#1F2937")
MUTED = colors.HexColor("#6B7280")
SOFT_V = colors.HexColor("#F1EEFF")
SOFT_O = colors.HexColor("#FFF4EC")
GRID_V = colors.HexColor("#D9D2FF")
GRID_O = colors.HexColor("#FED7B5")

STATUS = {  # key: (label, text colour, background)
    "D": ("Done", colors.HexColor("#15803D"), colors.HexColor("#DCFCE7")),
    "P": ("Partial", colors.HexColor("#B45309"), colors.HexColor("#FEF3C7")),
    "N": ("Planned", colors.HexColor("#475569"), colors.HexColor("#F1F5F9")),
}

MEMBERS = [
    ("M1", "Accounts & Security"),
    ("M2", "Catalogue & Search"),
    ("M3", "Shopping & Orders"),
    ("M4", "Engagement & Notifications"),
    ("M5", "Platform, Admin & UI"),
]

# sprint -> member -> [(feature, status)]
SPRINTS = [
    ("Sprint 1", "Foundation & Core Marketplace", [
        [("Email sign-up as customer or seller, with one-time code (OTP) verification", "D"),
         ("Sign-in with JWT access tokens and rotating httpOnly refresh tokens", "P"),
         ("Password reset by email code", "N"),
         ("Role-based access (customer / seller / admin) and ownership checks", "D"),
         ("Strong password policy with a live checklist on the form", "D")],
        [("Product model (brand, category, highlights, price, old price, stock, seller)", "D"),
         ("Add / Edit Product form with multi-image upload (Cloudinary, Multer fallback)", "P"),
         ("Category system (groups and sub-categories) with category pages", "P"),
         ("Product details page (gallery, zoom, specs, related products)", "D"),
         ("Seller product list (edit, delete, manage stock)", "D")],
        [("Cart drawer with a quantity stepper that stays within stock", "D"),
         ("Wishlist saved to the account, with sort orders", "P"),
         ("Shop / browse page with filters and pagination (20-50 per page)", "D"),
         ("Checkout with server-priced shipping (free delivery above a set amount)", "D"),
         ("Cash on delivery payment", "D")],
        [("My Account: profile overview and Update Profile page", "D"),
         ("Profile photo upload and address book (default address)", "D"),
         ("Profile set-up card with a progress bar", "N"),
         ("Email service (Gmail API or SMTP) with branded templates", "P"),
         ("Welcome email and welcome coupon for new members", "P")],
        [("Express 5 + MongoDB Atlas setup (MVC, env validation, graceful shutdown, auto-seed)", "D"),
         ("Shared TypeScript API contract types between client and server", "P"),
         ("Schema validation (Zod) on every request", "P"),
         ("Design system (violet theme), light/dark mode, mobile-first responsive layout", "D"),
         ("Homepage, header, footer, preloader and 404 page", "D")],
    ]),
    ("Sprint 2", "Orders, Search & Real-time", [
        [("Continue with Google (OAuth, account linking)", "D"),
         ("Optional two-step sign-in by email code", "N"),
         ("Sign-in paused for 15 minutes after 5 wrong passwords", "N"),
         ("Email alert on sign-in from a new device", "N"),
         ("Session management (see devices, sign out everywhere else)", "N")],
        [("Search by product name, brand or category", "D"),
         ("Filters (brand, category, price, rating, stock, deals) and 7 sort orders", "P"),
         ("Live search suggestions with highlighting and Tab to complete", "N"),
         ("Recent and popular searches", "N"),
         ("Public seller storefront (/store/:slug) with shop stats", "N")],
        [("Order placement and order model (price checked on the server, stock reduced)", "D"),
         ("Customer order list and order tracking timeline", "D"),
         ("Seller order list with status updates", "P"),
         ("Cancellation rules per role, with stock restored automatically", "P"),
         ("Promo codes and a note to the seller at checkout", "N")],
        [("Notification bell delivered live over Socket.IO", "N"),
         ("Notification history page", "N"),
         ("Order notifications (new order, status change, cancellation)", "N"),
         ("Order emails (confirmed, shipped, delivered, cancelled) sent in the background", "N"),
         ("Real-time customer-seller text chat", "N")],
        [("Admin panel layout and routing (with charts dashboard)", "D"),
         ("Seller applications: approve / reject with a reason", "D"),
         ("User management (search, filter, sort, block)", "N"),
         ("Admin order tracking and order stage control", "D"),
         ("Rate limiting, Helmet headers and request sanitisation middleware", "P")],
    ]),
    ("Sprint 3", "Trust, Returns & Reviews", [
        [("Cloudflare Turnstile bot check on sign-up and sign-in", "N"),
         ("Breached password check (Have I Been Pwned, k-anonymity)", "N"),
         ("AES-256-GCM encryption for phone, address and bKash number", "N"),
         ("Password / bKash change needs the current password and sends a notice", "P"),
         ("Verified email change", "N")],
        [("Seller discounts (percentage or fixed amount) shown as a sale price", "P"),
         ("Product variants (size, colour) with stock for each variant", "N"),
         ("Compare up to 4 products side by side", "N"),
         ("View and wishlist counts on each product (once a day per person)", "N"),
         ("Recently viewed products", "N")],
        [("Return / refund requests within 7 days, with photos and a bKash refund number", "N"),
         ("Return management (admin)", "N"),
         ("Seller payouts by bKash, less a 5% platform fee, with transaction ID recorded", "N"),
         ("Order invoice PDF download, laid out for each role", "N"),
         ("Transaction history and one-click copy of order numbers", "N")],
        [("Product reviews from verified buyers only (stars, headline, photos, edit or withdraw)", "N"),
         ("Seller ratings", "N"),
         ("Average rating and star breakdown on products and stores", "P"),
         ("Seller public replies to reviews, with notifications", "N"),
         ("Chat images, unread counts and read receipts", "N")],
        [("All Reviews page (admin)", "N"),
         ("Reporting a review, plus a moderation queue for reports", "N"),
         ("Seller payouts management page (admin)", "N"),
         ("Admin transaction list", "N"),
         ("Bangla / English language toggle", "N")],
    ]),
    ("Sprint 4", "Discovery, Alerts & Analytics", [
        [("Cookie and storage consent banner", "N"),
         ("Account data download and account closing", "N"),
         ("Audit log and security event logging", "N"),
         ("Strict Content Security Policy and security headers", "N"),
         ("/.well-known/security.txt", "N")],
        [("Homepage shelves (Flash deals, New arrivals, Trending, Best sellers, Under 500 Tk, For you)", "P"),
         ("\"Frequently bought together\" and similar products", "N"),
         ("Product Q&amp;A (ask the seller, answers shown on the product page)", "N"),
         ("Scheduled flash sales and campaigns with countdown (admin)", "P"),
         ("Brand pages with all products of a brand", "N")],
        [("\"Notify me when back in stock\"", "N"),
         ("Low-stock and sold-out alerts for sellers", "N"),
         ("Price-drop and low-stock alerts for customers (cart and wishlist)", "N"),
         ("Share a product to Facebook, WhatsApp, X, Telegram or email", "N"),
         ("Link previews with the product's title, price and photo", "N")],
        [("Notification preferences for each kind, in app and by email separately", "N"),
         ("Refer a friend by email (reward coupon, daily limits)", "N"),
         ("\"How It Works\" interactive guide for customers and sellers", "N"),
         ("Welcome notifications (site tour and profile set-up)", "N"),
         ("Browser / Android push notifications (Firebase Cloud Messaging)", "N")],
        [("Seller store analytics: sales, orders, average order value, fees", "P"),
         ("Analytics: categories, busy-hours grid, order locations, customer growth", "P"),
         ("Analytics: best sellers, top sellers, cancellation, return and promo rates", "N"),
         ("Analytics: failed searches, most viewed and most wishlisted products", "N"),
         ("Admin messages (notification and/or email to users or groups)", "N")],
    ]),
    ("Sprint 5", "AI, Moderation, Quality & Deployment", [
        [("API versioning (/api/v1)", "N"),
         ("Installable PWA (offline shell, home-screen icon)", "N"),
         ("Client error reporting and Sentry monitoring", "N"),
         ("Data clean-up and database backup scripts", "N"),
         ("Migration script to encrypt existing data", "N")],
        [("AI shopping assistant (Bangla, English or Banglish)", "N"),
         ("Tool-based answers from catalogue, help pages and the user's orders", "N"),
         ("Semantic product search with embeddings", "N"),
         ("Fallback to plain search when the model is busy, plus feedback and stats", "N"),
         ("Assistant evaluation suite", "N")],
        [("Automatic moderation rules for listings (spam, abuse, banned items)", "N"),
         ("Copied-photo detection (image hashing)", "N"),
         ("Odd-price detection on listings", "N"),
         ("Fake COD order risk check (repeat cancels, unreachable phone)", "N"),
         ("Moderation job queue with an AI model check", "N")],
        [("Per-page SEO metadata and schema.org Product data", "N"),
         ("robots.txt, sitemap and llms.txt", "N"),
         ("Legal pages (About, Contact, Privacy, Returns, Terms, Seller policy)", "N"),
         ("\"Flagged by system\" admin page, with audited access to flagged chats", "N"),
         ("UX helpers (toasts, error boundary, back-to-top button)", "P")],
        [("Unit, API and component tests (Vitest + Supertest)", "N"),
         ("CI with GitHub Actions (lint, typecheck, CodeQL, Dependabot)", "N"),
         ("Docker images and Compose files (development and production)", "N"),
         ("Deployment on Render (backend) and static hosting (frontend)", "P"),
         ("Lighthouse optimisation (95-100 scores) and demo data seed script", "P")],
    ]),
]

# ---------- styles ----------
TITLE = ParagraphStyle("T", fontName="Helvetica-Bold", fontSize=30, leading=36, textColor=VIOLET, alignment=TA_CENTER)
SUBT = ParagraphStyle("S", fontName="Helvetica-Bold", fontSize=17, leading=22, textColor=ORANGE, alignment=TA_CENTER)
META = ParagraphStyle("M", fontName="Helvetica", fontSize=11, leading=15, textColor=MUTED, alignment=TA_CENTER)
H1 = ParagraphStyle("H1", fontName="Helvetica-Bold", fontSize=20, leading=24, textColor=VIOLET)
H1SUB = ParagraphStyle("H1S", fontName="Helvetica", fontSize=11, leading=14, textColor=ORANGE, spaceAfter=6)
H2 = ParagraphStyle("H2", fontName="Helvetica-Bold", fontSize=13, leading=17, textColor=VIOLET, spaceBefore=8, spaceAfter=4)
BODY = ParagraphStyle("B", fontName="Helvetica", fontSize=9.5, leading=13.5, textColor=INK)
CELL = ParagraphStyle("C", fontName="Helvetica", fontSize=8.6, leading=10.6, textColor=INK)
CELLB = ParagraphStyle("CB", parent=CELL, fontName="Helvetica-Bold", textColor=VIOLET)
HEAD = ParagraphStyle("HD", parent=CELL, fontName="Helvetica-Bold", textColor=colors.white)


def P(text, style=CELL):
    return Paragraph(text, style)


def status_cell(key):
    label, fg, _ = STATUS[key]
    return Paragraph(f'<font color="{fg.hexval().replace("0x", "#")}"><b>{label}</b></font>', CELL)


def simple_table(header, rows, widths, head_bg, soft, grid):
    data = [[P(h, HEAD) for h in header]] + rows
    t = Table(data, colWidths=widths, repeatRows=1)
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), head_bg),
        ("GRID", (0, 0), (-1, -1), 0.5, grid),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ]
    for r in range(2, len(data), 2):
        style.append(("BACKGROUND", (0, r), (-1, r), soft))
    t.setStyle(TableStyle(style))
    return t


def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    w, _ = landscape(A4)
    canvas.drawString(15 * mm, 9 * mm, "ShopSphere - Sprint Feature Plan")
    canvas.drawRightString(w - 15 * mm, 9 * mm, f"Page {doc.page}")
    canvas.restoreState()


def counts(features):
    c = Counter(s for _, s in features)
    return c["D"], c["P"], c["N"]


def build():
    doc = SimpleDocTemplate(str(OUT), pagesize=landscape(A4), leftMargin=15 * mm, rightMargin=15 * mm,
                            topMargin=13 * mm, bottomMargin=16 * mm,
                            title="ShopSphere - Sprint Feature Plan", author="ShopSphere team")
    story = []
    all_feats = [f for _, _, members in SPRINTS for feats in members for f in feats]
    d, p, n = counts(all_feats)

    # ---- cover ----
    story += [Spacer(1, 22 * mm), P("ShopSphere", TITLE), Spacer(1, 4 * mm),
              P("Sprint Feature Implementation Plan", SUBT), Spacer(1, 7 * mm),
              P("5 sprints &nbsp;|&nbsp; 5 team members &nbsp;|&nbsp; 5 features per member per sprint "
                f"&nbsp;|&nbsp; {len(all_feats)} features in total", META), Spacer(1, 2 * mm),
              P(f"Current status: {d} done &nbsp;|&nbsp; {p} partly done &nbsp;|&nbsp; {n} planned", META),
              Spacer(1, 10 * mm)]
    story.append(simple_table(["Member", "Area of responsibility"],
                              [[P(m, CELLB), P(a)] for m, a in MEMBERS],
                              [38 * mm, 120 * mm], VIOLET, SOFT_V, GRID_V))
    story.append(Spacer(1, 8 * mm))
    story.append(simple_table(["Sprint", "Theme"],
                              [[P(s, CELLB), P(t)] for s, t, _ in SPRINTS],
                              [38 * mm, 120 * mm], ORANGE, SOFT_O, GRID_O))
    story.append(PageBreak())

    # ---- analysis page ----
    story += [P("Analysis: BookStoreBD vs ShopSphere", H1),
              P("How the reference plan was mapped onto this project", H1SUB)]
    story.append(P(
        "BookStoreBD is a second-hand book marketplace. ShopSphere is a general multi-vendor store built with "
        "MERN + TypeScript in an MVC structure, with three roles: <b>customer</b>, <b>seller</b> (applies, then "
        "an admin approves) and <b>admin</b>. The same five areas and five sprint themes are kept, so every "
        "member owns one area from Sprint 1 to Sprint 5. Book-only items were replaced with general e-commerce "
        "features:", BODY))
    story.append(Spacer(1, 3 * mm))
    swaps = [
        ("Book listing (author, ISBN, pages, condition)", "Product model (brand, category, highlights, price, stock, seller)"),
        ("Category system of ~100 book categories", "Category groups and sub-categories with category pages"),
        ("Seller shop page /shop/:username", "Public seller storefront /store/:slug (sellers already have a slug)"),
        ("Bangla-English phonetic search, voice search", "Product variants (size, colour) and product comparison"),
        ("Wanted board, duplicate-request merging, Request this book", "Frequently bought together, Product Q&amp;A, brand pages"),
        ("Delivery: 70 Tk Dhaka / 120 Tk elsewhere", "Server-priced shipping with a free-delivery threshold (already built)"),
        ("Android app API (/v1/app)", "Installable PWA"),
        ("Moderation evaluation suite", "Fake cash-on-delivery order risk check"),
        ("Light/dark mode in Sprint 3", "Already built, moved into the Sprint 1 design system"),
    ]
    story.append(simple_table(["BookStoreBD feature", "ShopSphere equivalent"],
                              [[P(a), P(b)] for a, b in swaps],
                              [120 * mm, 147 * mm], VIOLET, SOFT_V, GRID_V))
    story.append(Spacer(1, 4 * mm))
    story.append(P("Progress by sprint", H2))
    prog_rows = []
    for s, t, members in SPRINTS:
        feats = [f for m in members for f in m]
        sd, sp, sn = counts(feats)
        prog_rows.append([P(s, CELLB), P(t), P(str(sd)), P(str(sp)), P(str(sn)), P(f"{round((sd + sp * 0.5) / len(feats) * 100)}%")])
    story.append(simple_table(["Sprint", "Theme", "Done", "Partial", "Planned", "Progress"], prog_rows,
                              [30 * mm, 107 * mm, 30 * mm, 30 * mm, 30 * mm, 40 * mm], ORANGE, SOFT_O, GRID_O))
    story.append(Spacer(1, 3 * mm))
    story.append(P("<b>Done</b> = working in the code today. <b>Partial</b> = a first version exists but the item as "
                   "written is not finished (for example, sign-up works but has no OTP step; product photos are "
                   "image links, not uploads). <b>Planned</b> = not started. Progress counts a partial item as half.",
                   BODY))
    story.append(PageBreak())

    # ---- sprint pages ----
    for i, (s, theme, members) in enumerate(SPRINTS):
        story += [P(f"{s}: {theme}", H1), P("Each member delivers 5 features in this sprint.", H1SUB)]
        rows, spans = [], []
        r = 1
        for (mid, area), feats in zip(MEMBERS, members):
            for k, (feat, st) in enumerate(feats, 1):
                rows.append([P(mid, CELLB) if k == 1 else "", P(area) if k == 1 else "",
                             P(str(k)), P(feat), status_cell(st)])
            spans.append(r)
            r += len(feats)
        t = Table([[P(h, HEAD) for h in ("Member", "Area", "#", "Feature", "Status")]] + rows,
                  colWidths=[20 * mm, 45 * mm, 10 * mm, 170 * mm, 22 * mm], repeatRows=1)
        style = [
            ("BACKGROUND", (0, 0), (-1, 0), VIOLET),
            ("GRID", (0, 0), (-1, -1), 0.5, GRID_V),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 3.2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3.2),
        ]
        for j, start in enumerate(spans):
            end = start + 4
            style += [("SPAN", (0, start), (0, end)), ("SPAN", (1, start), (1, end))]
            if j % 2 == 1:
                style.append(("BACKGROUND", (0, start), (-2, end), SOFT_V))
        for row_i, row in enumerate(rows, 1):
            key = next(st for _, st in [x for m in members for x in m][row_i - 1:row_i])
            style.append(("BACKGROUND", (4, row_i), (4, row_i), STATUS[key][2]))
        t.setStyle(TableStyle(style))
        story.append(t)
        if i < len(SPRINTS) - 1:
            story.append(PageBreak())

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    build()
