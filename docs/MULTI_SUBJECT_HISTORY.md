# Subject workspaces — first implementation

The default teacher account remains the platform owner. Subject teacher accounts use a separate login mode and never receive the existing globally privileged teacher role. Each subject workspace has one assigned teacher; an account may teach multiple workspaces. Students continue signing in with their existing access keys. Only the owner can enroll existing students in a subject workspace. Subject teachers see only their assigned workspace and roster; students see their own attempts and active questions for enrolled workspaces.

## History / DIM

- The owner creates a subject teacher, chooses History and creates a workspace with a programme year.
- The teacher can publish immutable questions, archive them and inspect roster and recent attempts.
- Azerbaijan history and world history are separate strands.
- Single-choice and chronological ordering are automatically scored. Source-based written answers remain pending until a teacher reviews the rubric and assigns 0, 0.5 or 1 with feedback.
- Student practice scores are not official DIM admission scores. The 2027 notice is at https://dim.gov.az/az/metbuat/xeberler/abituriyentlerin-nezerine-6 ; it describes source-based written tasks in the II and III groups.
- No copyrighted DIM test bank or complete curriculum is shipped. Teachers supply questions and references; the module is not a full timed DIM mock exam.

## Deployment and verification

Apply the new migration via the existing `bun run migrate` workflow on a test database first. Use the existing teacher login screen and choose Subject teacher sign-in for restricted accounts. Open Subjects & teachers from the owner or student navigation. Existing English learning routes and data are unchanged.

Run `bun run verify`, database acceptance, and the isolated UAT before using real student data. Specifically verify direct navigation to legacy teacher endpoints by restricted accounts, cross-workspace and cross-student requests, disabling a subject teacher, enrollment revocation, answer-key visibility, and preservation of old English data. No production migration is performed by this branch.

## Known scope and follow-up

This is an additive MVP, not a full multi-tenant conversion of existing English tables. Students still have legacy learning access according to existing rules. New history workspaces are isolated; legacy teacher privileges remain with the owner. The first UI limits question/attempt/roster lists to 200 rows each; add pagination and full analytics before large-scale rollout. Existing backup/export UI and Drizzle schema metadata do not yet incorporate the new tables; take a full PostgreSQL backup and do not rely on legacy backup exports for subject workspaces. English and Azerbaijani interface strings are provided; Russian and Turkish fall back to English for new controls. Future work: student onboarding per subject, teacher password recovery, programme import, exam builder with source clusters, rich map/image questions, analytics and full backup/restore integration.

## Timed exam phase

The new protected exam bank adds coded multiple selection and a timed custom or DIM-2027-format examination. The official template validates 22 closed questions, five coded questions and three written responses sharing one source. Teachers must explicitly mark questions as exam-only before selecting them. Students cannot access these through ordinary practice. The database owns attempt uniqueness, deadlines, saved answers, finalization and one-time written reviews. The UI shows the saved-answer count; unsaved drafts are not graded. The points shown are raw practice points, not official weighted admission scores. The current module supports chronology and multiple selection as coded formats; additional formats and full programme taxonomy remain future work.

A database acceptance fixture now exercises cross-student saves, protected questions, timer persistence, grading, manual review and overdue finalization. A Playwright test exercises the owner → subject teacher → enrolled student → teacher review flow. The browser runner is pinned to Ubuntu 24.04 because Playwright 1.55 is incompatible with Ubuntu 26.04.

## Learning phase

Teachers can publish topic-based notes, references and chronological timelines in both history strands; students can filter and mark lessons as complete. Published lessons are immutable and can be archived. Topic analytics aggregate the latest graded practice response per student and question, excluding pending answers, inactive memberships, and exam-only items. Scores under 60% are flagged for revision; this threshold is a local learning heuristic, not a DIM grading rule. Teacher content is not a complete official programme import. Refer to the September 10, 2026 DIM notice, including the guidance on grades 6 and 7 textbook editions. The current list limits are 500 lessons and 1,000 completion rows; the analytics SQL is not restricted to those UI list limits.

Additional database and browser acceptance fixtures cover lesson completion idempotency, cross-workspace access, immutable lessons and topic mastery recalculation when a learner corrects a mistake.

## Subject-only student onboarding

A scoped teacher can create a new student in an assigned workspace and receives one access key, stored only as a hash. New subject-only accounts use the existing single-key sign-in page and are directed to the subject portal. They do not receive the legacy student role and are excluded from `current_student_id()`; existing students retain their legacy access. Profile, key and enrollment are committed together, with authentication-user compensation on failure. The owner remains responsible for adding pre-existing students to other workspaces and recovering/replacing their access keys. A subject teacher can disable or restore an existing enrollment in their own workspace, but cannot enroll another teacher's existing student by guessing a username.

Database acceptance also checks subject-only account creation by a restricted teacher, rejection of cross-workspace provisioning, one-key registration, session revocation, and preservation of the legacy student's identity. Browser acceptance covers the new account's direct subject login and refusal of the legacy student route.

## Platform separation (revised architecture)

- `/admin`: platform owner only; select English or History and create a restricted account with its initial workspace atomically. Owner login and first setup land here. The original global English teacher installation is retained as a separate administrator-only legacy maintenance link; it is **not** yet a fully migrated multi-teacher English engine. Existing English students continue using their original dashboard. New teachers have neither the global teacher role nor other teachers' workspaces.
- `/history` and `/english`: subject-specific teacher/student interfaces, automatic login redirects, separate navigation and server-side authorization. History includes question bank, situations (source-based written responses), library, atlas, exams and review. Scoped English has a new question bank, custom exams and teacher-authored library, reading, listening reference and vocabulary materials; the rich legacy English exercises and import pipeline still require migration. No history teacher can access language materials. Legacy experimental enrollments are not accessible to old English students and are not deleted by the migration. New subject-only students cannot be enrolled in a different workspace. The administrator retains platform-wide privileges for maintenance.
- The historical atlas queries the UC Merced GIS Center's aligned Cliopatria v1.2 public ArcGIS layer, displays exact available historical snapshots, polygon areas, names and linked reference records. Source: https://ucmerced-giscenter.github.io/cliopatria/developer.html ; data CC BY 4.0; Bennett et al., Scientific Data 12, 247 (2025). No fabricated or interpolated boundaries. The source offers snapshots rather than every year, and the external endpoint may be unavailable. A curated 1918 event set is included in Azerbaijani; this is a starter dataset, not comprehensive historical content. Library currently supports textual materials and HTTPS source links; direct file upload remains a follow-up.

## UAT hardening

Library lessons can include a private PDF up to 5 MiB, stored outside the legacy English media catalogue. Access requires a live workspace membership and yields a two-minute signed download URL; previously issued links remain valid until expiration. Published files remain immutable with the lesson. Scoped teachers can replace a pupil's key, atomically revoking the old key and existing sessions. Login revalidates the key and membership transactionally after issuing provider tokens. The setup-isolated-uat script generates per-project image tags and supports FLUENTFORGE_UAT_HOST_BUILD_NETWORK=1 for Linux build DNS problems. It refuses to overwrite a preexisting environment. Legacy in-app backups still omit scoped content: use full PostgreSQL plus storage backups until migration is implemented. A full-feature migration of the legacy English engine into independent workspaces is still outstanding.

Scoped teacher authentication now additionally requires a registered session bound to the credential epoch. Administrator password resets disable the account during the provider update, revoke existing teacher and associated pupil sessions, and re-enable only a previously enabled account after success. Disabling a teacher or an individual enrollment revokes existing sessions; account reactivation requires a fresh login. Existing scoped teachers must sign in again after migration 0056. Legacy administrator authentication is unchanged.

## Scoped document import and question editor

The shared processing-service is reused for PDF/native text, Azerbaijani Tesseract OCR, images, Word, Excel and CSV. Teachers upload into a private workspace-specific path, review extracted candidates, edit question/answer/subject/topic, save review drafts and explicitly verify every selected row before a transactional batch publication. Duplicate active questions with identical prompt, strand, kind, options and source text are skipped; a committed job is idempotent. PDF source crops can be viewed when extraction supplies coordinates. Visual assets still require manual reconstruction in this version; unsupported question types or missing keys are not silently approved. Files are limited to 100 MiB and imports to 500 detected questions per job; split larger documents. This is a shared scoped pipeline, not a permission shortcut into the legacy English global source catalogue. The common visual editor supports per-option inputs, radio/checkbox answer keys, ordering, and bulk option paste. The latest 200 question query still needs pagination for large banks.
