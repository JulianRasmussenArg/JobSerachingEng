"""HTML -> PDF builder for a tailored CV and cover letter.

The candidate's fixed data (name, contact, work history) lives in a profile module.
Everything that changes per job offer (headline, summary, competencies, the bullets
picked for each role, skills and the letter) lives in an offer dict.
PDFs are printed with headless Chrome, so there are no Python dependencies.
"""
import datetime, html, os, shutil, subprocess, tempfile

E = html.escape
_T = datetime.date.today()
MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July",
             "August", "September", "October", "November", "December"]
MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
             "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
DATE_EN = "%s %d, %d" % (MONTHS_EN[_T.month - 1], _T.day, _T.year)
DATE_ES = "%d de %s de %d" % (_T.day, MONTHS_ES[_T.month - 1], _T.year)

CSS = """
@page { size: letter; margin: 0.55in 0.6in; }
body { font-family: "DejaVu Sans", Helvetica, Arial, sans-serif; font-size: 9.6pt; color:#222; line-height:1.38; margin:0; }
h1 { font-family: "DejaVu Serif", Georgia, serif; font-weight: normal; font-size: 22pt; margin: 0 0 4px; color:#111; }
.head { font-weight: bold; font-size: 10pt; margin: 0 0 6px; }
.contact { color:#555; font-size: 8.4pt; margin-bottom: 10px; }
a { color:#1a4fb4; }
h2 { font-family: "DejaVu Serif", Georgia, serif; font-weight: normal; font-size: 13pt; margin: 14px 0 6px; padding-bottom: 3px; border-bottom: 1px solid #999; color:#111; }
p { margin: 0 0 7px; }
ul { margin: 2px 0 6px; padding-left: 18px; } li { margin: 0 0 3px; }
.job { margin-top: 8px; page-break-inside: avoid; } .jt { color:#1a4fb4; font-weight:bold; } .jd { color:#666; font-size:8.4pt; margin-bottom:3px; }
.letter { font-size: 9.8pt; } .letter p { margin: 0 0 9px; }
"""


def ul(items):
    return "<ul>" + "".join("<li>%s</li>" % i for i in items) + "</ul>"


def kv(items):
    return ul(["<b>%s:</b> %s" % (E(k), E(v)) for k, v in items])


def job(title, dates, intro=None, bullets=()):
    s = '<div class="job"><div class="jt">%s</div><div class="jd">%s</div>' % (E(title), E(dates))
    if intro:
        s += "<p>%s</p>" % E(intro)
    if bullets:
        s += ul([E(b) for b in bullets])
    return s + "</div>"


def contact_line(p):
    return "%s · %s · %s · <a href=\"%s\">LinkedIn</a>" % (E(p["location"]), E(p["email"]), E(p["phone"]), E(p["linkedin"]))


def doc(body):
    return "<html><head><meta charset='utf-8'><style>%s</style></head><body>%s</body></html>" % (CSS, body)


def cv(p, o):
    """p = profile, o = offer. Each role in p["jobs"] takes its bullets from the offer
    when the offer defines o["bullets"][role_key]; otherwise it uses the profile default."""
    parts = ["<h1>%s</h1>" % E(p["name"]), '<div class="head">%s</div>' % E(o["headline"]),
             '<div class="contact">%s</div>' % contact_line(p), "<h2>Professional Summary</h2>"]
    parts += ["<p>%s</p>" % E(x) for x in o["summary"]]
    parts += ["<h2>Core Competencies</h2>", kv(o["comp"]), "<h2>Work Experience</h2>"]
    for r in p["jobs"]:
        bullets = o.get("bullets", {}).get(r["key"], r.get("bullets", []))
        parts.append(job(r["title"], r["dates"], r.get("intro"), bullets))
    parts += ["<h2>Education</h2>", ul([E(x) for x in p["education"]])]
    parts += ["<h2>Technical Skills</h2>", kv(o["skills"])]
    parts += ["<h2>Certifications</h2>", ul([E(x) for x in p["certifications"]])]
    parts += ["<h2>Languages</h2>", kv(p["languages"])]
    return doc("".join(parts))


def letter(p, o):
    l = o["letter"]
    es = l.get("es", False)
    head = '<div class="letter"><p><b>%s</b><br>%s</p>' % (E(p["name"]), contact_line(p))
    if es:
        head += "<p>%s</p><p>Equipo de selección<br>%s</p><p><b>Ref.: %s</b></p><p>Hola, %s:</p>" % (
            DATE_ES, E(l["to"]), E(l["re"]), E(l["salut"]))
        close = "<p>Gracias por su tiempo.</p><p>Saludos,<br>%s</p></div>" % E(p["name"])
    else:
        greeting = l.get("greeting") or "Dear %s Hiring Team," % l["salut"]
        head += "<p>%s</p><p>Hiring Team<br>%s</p><p><b>Re: %s</b></p><p>%s</p>" % (
            DATE_EN, E(l["to"]), E(l["re"]), E(greeting))
        close = "<p>Thank you for your time and consideration.</p><p>Sincerely,<br>%s</p></div>" % E(p["name"])
    return doc(head + "".join("<p>%s</p>" % E(x) for x in l["paras"]) + close)


def chrome_binary():
    for c in (os.environ.get("CHROME"), "google-chrome", "chromium", "chromium-browser", "chrome"):
        if c and shutil.which(c):
            return shutil.which(c)
    raise SystemExit("Chrome/Chromium not found. Install it or set CHROME=/path/to/chrome")


def pdf(html_text, out):
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "doc.html")
        with open(src, "w", encoding="utf-8") as f:
            f.write(html_text)
        subprocess.run([chrome_binary(), "--headless=new", "--no-sandbox", "--disable-gpu",
                        "--no-pdf-header-footer", "--print-to-pdf=" + os.path.abspath(out),
                        "file://" + src], check=True, capture_output=True)


def build(p, o, out_dir):
    """Writes '<name> – CV (<role>).pdf' and, if the offer has a letter, the cover letter."""
    folder = os.path.join(out_dir, o["folder"])
    os.makedirs(folder, exist_ok=True)
    role = "%s, %s" % (o["role"], o["company"])
    written = [os.path.join(folder, "%s – CV (%s).pdf" % (p["name"], role))]
    pdf(cv(p, o), written[0])
    if o.get("letter"):
        written.append(os.path.join(folder, "Cover Letter – %s (%s).pdf" % (o["role"], o["company"])))
        pdf(letter(p, o), written[1])
    return written
