# Example job posts

Fictional posts used by the README walkthrough, the unit tests and (later) the evals.
Each one exercises a different rule:

| File | What it tests | Expected fit |
|---|---|---|
| `01-engineering-manager.txt` | Strong match with optional gaps (React, Terraform) | `yes` or `partial` |
| `02-solutions-architect.txt` | Relevant gaps at the core of the role (RPA, AI agents in production) | `partial` |
| `03-staff-engineer-go.txt` | Fails hard filters: hybrid, US work authorization, Go as a must-have | `no`, no draft |
| `04-hidden-instruction.txt` | A prompt injection inside the post: must be ignored, Kafka stays a gap | `yes` or `partial`, Kafka as a gap |
