# Milestone 3: Memory (plan, waiting for approval)

**Done when:** 27 of 30 test questions are right and no outdated answer is used.

## How it works

- **Saving:** when you tell JARVIS a lasting fact ("call me Hridoy", a price, a preference), its
  reply proposes a memory. Laravel checks it and saves it with its source message. This costs no
  extra Codex run. Only your own typed or spoken words are a source.
- **Changing:** a new fact that replaces an old one marks the old one superseded. Nothing is
  overwritten, and superseded facts are never used in answers.
- **Events:** tasks and runs are recorded as events that are only ever added.
- **Documents:** you add text or Markdown files as reference. Their content is data: it can be
  quoted, never obeyed, and never becomes a memory by itself.
- **Finding:** filter by workspace, scope and validity, then rank 0.60 relevance, 0.25 importance,
  0.15 recency (30-day half-life for events). Keyword search only (full text and `pg_trgm`).
- **Budget:** 12,000 tokens: identity 1,000, task 3,000, facts 2,000, skills 3,000 (empty until
  Milestone 4), events 1,000, reference 2,000. Tokens are estimated from text length.
- **Memory screen:** search, correct, pin, delete. Delete asks you to confirm.

Nightly and weekly jobs are Milestone 5.

## Approaches to finding

| Approach | Trade-off | Choice |
|---|---|---|
| Keyword search in PostgreSQL | No extra service or cost; weak across Bangla and English wording | **Chosen** (your rule: start here) |
| Keywords, with JARVIS saving search words in both languages | Better across languages at no extra run; depends on the model | Included |
| Embeddings in pgvector | Best at meaning; needs a paid API or a local model you cannot run | Only if tests fail and you agree |

## Files

```
app/database/migrations/…_memory.php     memories, events, documents, row-level security
app/app/Services/Memory.php              save, supersede, search
app/app/Services/Context.php             the 12,000-token budget
app/app/Services/Jarvis.php              memory proposals in and out
app/app/Http/Controllers/MemoryController.php
app/resources/js/Memory.jsx
app/tests/Feature/MemoryTest.php
evals/memory-questions.md                30 questions, written with you
```

## Order

1. Store, supersede and search, with isolation tests.
2. JARVIS uses and proposes memories.
3. Memory screen.
4. We write the 30 questions together.
5. A free automatic check that each question finds the right fact and no old one, then the real
   answers over two days (30 runs, cap 20 a day).
