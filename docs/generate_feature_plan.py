"""Generates docs/ShopSphere-Feature-Plan.pdf — run: python docs/generate_feature_plan.py"""
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

OUT = Path(__file__).with_name("ShopSphere-Feature-Plan.pdf")

PRIMARY = colors.HexColor("#5B3DF5")
INK = colors.HexColor("#0F172A")
MUTED = colors.HexColor("#64748B")
SOFT = colors.HexColor("#EFEBFF")
BORDER = colors.HexColor("#E5E7EB")
DONE = colors.HexColor("#16A34A")
TODO = colors.HexColor("#F59E0B")

MEMBERS = [
    ("M1", "Member 1", "Backend — Auth, Users & Business Rules"),
    ("M2", "Member 2", "Backend — Products, Orders & Security"),
    ("M3", "Member 3", "Frontend — Pages & UI"),
    ("M4", "Member 4", "Frontend — Cart, State & Testing"),
    ("M5", "Member 5", "Full-stack — Admin, Integrations & DevOps"),
]

# (sprint title, goal, [(id, feature, one-line description, layer, member, done?)])
SPRINTS = [
    ("Sprint 1 — Foundation", "Project skeleton, database and the public storefront.", [
        (1, "Project setup (MERN + MVC)", "React (Vite) + Express + Node project, MVC folders, env files, README.", "Full-stack", "M5", True),
        (2, "MongoDB Atlas connection & seed", "Mongoose connection, health check, demo data seed and auto-seed on empty DB.", "Backend", "M1", True),
        (3, "Product, Category & Banner APIs", "REST endpoints with search, category filter, sort, pagination and brands.", "Backend", "M2", True),
        (4, "Homepage", "Hero slider, categories, flash sale, promos, tabs, brands, reviews, newsletter, footer.", "Frontend", "M3", True),
        (5, "Shop page + local cart & wishlist", "Search/filter/sort page, cart drawer and wishlist saved in localStorage.", "Frontend", "M4", True),
    ]),
    ("Sprint 2 — Users & Authentication", "Customers can create an account and sign in securely.", [
        (6, "Register & login API", "User model, bcrypt password hashing, JWT issued on register/login.", "Backend", "M1", False),
        (7, "Auth & role middleware", "protect() and admin() middleware; guard all write endpoints.", "Backend", "M2", False),
        (8, "Login & Register pages", "Forms with validation, AuthContext, token stored and sent with API calls.", "Frontend", "M3", False),
        (9, "Protected routes & account menu", "Private routes, header dropdown (profile, orders, logout).", "Frontend", "M4", False),
        (10, "Forgot / reset password", "Email reset link with expiring token (Nodemailer) + reset page.", "Full-stack", "M5", False),
    ]),
    ("Sprint 3 — Product Experience", "Rich product pages and better discovery.", [
        (11, "Product details page", "Route /product/:id with image gallery, specs, stock, related products.", "Frontend", "M3", False),
        (12, "Reviews & ratings", "Logged-in buyers post reviews; product rating/review count auto-update.", "Full-stack", "M1", False),
        (13, "Advanced filters & pagination", "Price range, brand, rating filters and page numbers on the shop page.", "Backend", "M2", False),
        (14, "Wishlist in user account", "Save wishlist to the database + dedicated wishlist page.", "Full-stack", "M4", False),
        (15, "Search autocomplete", "Live product suggestions under the search bar while typing.", "Full-stack", "M5", False),
    ]),
    ("Sprint 4 — Cart & Checkout", "A customer can place a real order.", [
        (16, "Cart saved per user", "Cart stored in DB for logged-in users, merged with the guest cart on login.", "Full-stack", "M4", False),
        (17, "Order model & place-order API", "Create order, validate prices server-side, reduce stock.", "Backend", "M2", False),
        (18, "Checkout page", "Shipping address, delivery option, order summary and confirmation page.", "Frontend", "M3", False),
        (19, "Coupon / promo codes", "Coupon model (e.g. SPHERE500), min-order and expiry rules, apply at checkout.", "Full-stack", "M1", False),
        (20, "Payment integration", "Cash on Delivery + SSLCommerz / bKash sandbox with success/fail callbacks.", "Full-stack", "M5", False),
    ]),
    ("Sprint 5 — Customer Account & Admin Panel", "Customers manage orders; staff manage the store.", [
        (21, "My Account page", "Edit profile, saved addresses and change password.", "Frontend", "M3", False),
        (22, "Order history & tracking", "List of orders and a status timeline (placed → shipped → delivered).", "Full-stack", "M4", False),
        (23, "Admin dashboard", "Sales, orders and customer stats with simple charts.", "Full-stack", "M5", False),
        (24, "Admin product & category management", "CRUD forms with image upload (Cloudinary / Multer).", "Full-stack", "M2", False),
        (25, "Admin order management", "Update order status, cancel / refund, view customer details.", "Full-stack", "M1", False),
    ]),
    ("Sprint 6 — Quality & Launch", "Make it safe, fast, tested and live.", [
        (26, "Email notifications", "Order confirmation and shipping-update emails.", "Backend", "M1", False),
        (27, "Security hardening", "Helmet, rate limiting, input validation, strict CORS, sanitising queries.", "Backend", "M2", False),
        (28, "SEO & performance", "Page titles/meta, image optimisation, code splitting, Lighthouse > 90.", "Frontend", "M3", False),
        (29, "Automated tests", "Jest + Supertest for APIs, React Testing Library for key pages.", "Full-stack", "M4", False),
        (30, "Deployment & CI/CD", "Backend on Render/Railway, frontend on Vercel, GitHub Actions pipeline.", "DevOps", "M5", False),
    ]),
]

styles = getSampleStyleSheet()
H1 = ParagraphStyle("H1", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=24, leading=30, textColor=INK, spaceAfter=6, alignment=0)
SUB = ParagraphStyle("Sub", parent=styles["Normal"], fontSize=10.5, textColor=MUTED, leading=14)
H2 = ParagraphStyle("H2", parent=styles["Heading2"], fontName="Helvetica-Bold", fontSize=14, textColor=PRIMARY, spaceBefore=6, spaceAfter=2)
GOAL = ParagraphStyle("Goal", parent=styles["Normal"], fontSize=9.5, textColor=MUTED, spaceAfter=6)
CELL = ParagraphStyle("Cell", parent=styles["Normal"], fontSize=9, leading=11.5, textColor=INK)
CELL_B = ParagraphStyle("CellB", parent=CELL, fontName="Helvetica-Bold")
HEAD = ParagraphStyle("Head", parent=CELL, fontName="Helvetica-Bold", textColor=colors.white)
CENTER = ParagraphStyle("Center", parent=CELL, alignment=TA_CENTER)

member_name = {code: name for code, name, _ in MEMBERS}


def table(rows, widths, header_bg=PRIMARY, zebra=True):
    t = Table(rows, colWidths=widths, repeatRows=1)
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), header_bg),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("LINEBELOW", (0, 0), (-1, -1), 0.5, BORDER),
        ("BOX", (0, 0), (-1, -1), 0.5, BORDER),
    ]
    if zebra:
        for r in range(2, len(rows), 2):
            style.append(("BACKGROUND", (0, r), (-1, r), colors.HexColor("#F8F7FF")))
    t.setStyle(TableStyle(style))
    return t


def status(done):
    color = "#16A34A" if done else "#B45309"
    return Paragraph(f'<font color="{color}"><b>{"Done" if done else "To do"}</b></font>', CENTER)


def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(15 * mm, 8 * mm, "ShopSphere — MERN E-commerce · Feature & Sprint Plan")
    canvas.drawRightString(doc.pagesize[0] - 15 * mm, 8 * mm, f"Page {doc.page}")
    canvas.restoreState()


def build():
    doc = SimpleDocTemplate(
        str(OUT), pagesize=landscape(A4),
        leftMargin=15 * mm, rightMargin=15 * mm, topMargin=14 * mm, bottomMargin=16 * mm,
        title="ShopSphere Feature & Sprint Plan", author="ShopSphere Team",
    )
    W = doc.width
    story = [
        Paragraph("ShopSphere — Feature &amp; Sprint Plan", H1),
        Paragraph(
            "30 features · 6 sprints (2 weeks each) · 5 team members · Stack: MongoDB Atlas, Express.js, React (Vite), Node.js — MVC architecture. "
            "Each member owns one feature per sprint. Work through the features in order; Sprint 1 is already implemented.",
            SUB,
        ),
        Spacer(1, 10),
        Paragraph("Team", H2),
    ]

    team_rows = [[Paragraph(h, HEAD) for h in ("Code", "Member", "Focus area", "Features owned")]]
    for code, name, focus in MEMBERS:
        owned = [f"#{f[0]}" for _, _, fs in SPRINTS for f in fs if f[4] == code]
        team_rows.append([Paragraph(f"<b>{code}</b>", CELL), Paragraph(name, CELL), Paragraph(focus, CELL), Paragraph(", ".join(owned), CELL)])
    story.append(table(team_rows, [0.08 * W, 0.15 * W, 0.42 * W, 0.35 * W]))
    story.append(Spacer(1, 10))

    overview = [[Paragraph(h, HEAD) for h in ("Sprint", "Goal", "Features", "Status")]]
    for i, (title, goal, fs) in enumerate(SPRINTS, 1):
        done = sum(f[5] for f in fs)
        overview.append([
            Paragraph(f"<b>{title}</b>", CELL), Paragraph(goal, CELL),
            Paragraph(f"#{fs[0][0]} – #{fs[-1][0]}", CENTER),
            status(done == len(fs)) if done in (0, len(fs)) else Paragraph(f"{done}/{len(fs)} done", CENTER),
        ])
    story += [Paragraph("Sprint overview", H2), table(overview, [0.30 * W, 0.46 * W, 0.12 * W, 0.12 * W])]

    for title, goal, fs in SPRINTS:
        rows = [[Paragraph(h, HEAD) for h in ("#", "Feature", "What to build", "Layer", "Owner", "Status")]]
        for fid, name, desc, layer, member, done in fs:
            rows.append([
                Paragraph(str(fid), CENTER), Paragraph(name, CELL_B), Paragraph(desc, CELL),
                Paragraph(layer, CELL), Paragraph(f"{member_name[member]} ({member})", CELL), status(done),
            ])
        block = [
            Spacer(1, 12),
            Paragraph(title, H2),
            Paragraph(goal, GOAL),
            table(rows, [0.05 * W, 0.22 * W, 0.42 * W, 0.09 * W, 0.13 * W, 0.09 * W]),
        ]
        story.append(KeepTogether(block))

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    build()
