"""Two fictional offers. In real use the agent drafts one of these dicts per job post,
after the fit analysis, and the candidate reviews it before any PDF is sent.

Rules the drafts follow:
- Only use experience that exists in the profile. No invented projects or metrics.
- Order and pick bullets so the most relevant experience for this post comes first.
- If the post asks for something the candidate lacks, the letter names the gap plainly.
"""

SK_FE = ("Frontend", "React: minor features and maintenance only")

OFFERS = [
    dict(folder="01 Example Corp", company="Example Corp", role="Engineering Manager",
         headline="Engineering Manager · Backend Teams, Delivery & People Leadership",
         summary=["Engineering leader with 10+ years in software and several years managing remote teams.",
                  "Backend background in Node.js / TypeScript and Java; I run delivery with clear planning and metrics."],
         comp=[("People leadership", "hiring, 1:1s, feedback, performance and career growth"),
               ("Delivery", "planning, prioritization and dependencies across teams"),
               ("Backend", "REST APIs, integrations and relational databases")],
         bullets={"current": ["Lead a cross-functional team of 10; own planning and prioritization.",
                              "Set standards for code review, CI/CD and automated testing."]},
         skills=[("Languages", "TypeScript, Java, Python"), ("Backend", "Node.js, Spring Boot, REST"),
                 ("Cloud", "AWS (Lambda)"), SK_FE],
         letter=dict(to="Example Corp", re="Engineering Manager", salut="Example Corp",
                     paras=["I am applying for the Engineering Manager role at Example Corp.",
                            "At Globex Software I managed several remote teams: hiring, 1:1s, roadmaps and delivery metrics.",
                            "One honest note: my React experience is limited to minor features and maintenance, so on the "
                            "front end I would rely on the team's strength and focus on architecture and delivery.",
                            "I would welcome the chance to talk."])),
    dict(folder="02 Ejemplo SA", company="Ejemplo SA", role="Technical Lead",
         headline="Technical Lead · Backend, Cloud & Team Mentoring",
         summary=["Backend engineer and tech lead with hands-on experience in Node.js and Java services."],
         comp=[("Technical leadership", "design reviews, mentoring and code standards"),
               ("Cloud", "serverless backends and migrations")],
         skills=[("Languages", "TypeScript, Java"), ("Cloud", "AWS (Lambda)")],
         letter=dict(es=True, to="Ejemplo SA", re="Technical Lead", salut="equipo de Ejemplo SA",
                     paras=["Me postulo al puesto de Technical Lead.",
                            "En Initech construí APIs e integraciones en Node.js y Java, y migré un monolito a servicios en la nube.",
                            "Quiero ser claro con un gap: no usé Go en producción, que el aviso menciona como deseable."])),
]
