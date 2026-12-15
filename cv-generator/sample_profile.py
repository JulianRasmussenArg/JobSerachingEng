"""Fictional candidate used to show how the generator works. Replace with your own data."""

PROFILE = dict(
    name="Alex Sample",
    location="Springfield (Remote)",
    email="alex.sample@example.com",
    phone="+1 555 0100",
    linkedin="https://www.linkedin.com/in/example",
    jobs=[
        dict(key="current", title="Solution Lead — Acme Consulting", dates="2024 – Present",
             intro="Own the technical strategy and delivery of client solutions with a cross-functional team.",
             bullets=["Lead a team of 10 from planning through release.",
                      "Set standards for code review, CI/CD and automated testing."]),
        dict(key="em", title="Engineering Manager — Globex Software", dates="2021 – 2024",
             intro="Managed several remote teams working for international clients.",
             bullets=["Hiring, 1:1s, feedback and career growth.",
                      "Defined roadmaps, KPIs and delivery metrics."]),
        dict(key="dev", title="Senior Software Engineer — Initech", dates="2015 – 2021",
             bullets=["Built REST APIs and integrations in Node.js and Java.",
                      "Migrated a monolith to services on a public cloud."]),
    ],
    education=["B.Sc. in Computer Science — Example University, 2014"],
    certifications=["Example Cloud Practitioner — Example Vendor, 2022"],
    languages=[("English", "native"), ("Spanish", "professional working proficiency")],
)
