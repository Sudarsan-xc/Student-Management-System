STUDENTDESK INTEGRATED EXAM PORTAL UPDATE

1. This package is for the StudentDesk project only. It does NOT use MacroSupport Shared.
2. Replace your existing StudentDesk files with index.html, app.js, styles.css and config.js.
3. Upload the complete exam-portal folder beside those files.
4. In config.js, enter the URL and anon/publishable key from the StudentDesk Supabase project only. Never use service_role.
5. Run the complete schema.sql in the StudentDesk Supabase SQL Editor. It creates the student-management tables (including grade_sections and homework_marks) and exam portal tables in the same project.
6. Set AI_WORKER_URL to your deployed Cloudflare Worker URL. The Worker must be configured with your Gemini API key.
7. Publish the whole folder to the same GitHub Pages repository. The Exam Portal menu opens exam-portal/index.html and uses the same StudentDesk login session/project.

Sidebar: Dashboard, Students, Exam Portal, Reports, Sign out. The Parents/Guardians, Attendance, Examinations, Fees & Payments and Documents links are hidden from the sidebar; their legacy tables are retained in the SQL for compatibility and are not dropped.

Existing student list, class sections, bulk name entry, student details, marks entry and regular homework marks code is preserved.

Important: This SQL uses owner_id defaults and owner-only RLS. If you already have older StudentDesk records created without owner_id, do not run the SQL blindly over production data; first make a database backup and review those legacy rows. The SQL does not delete them.


FEATURES AVAILABLE IN THIS UPDATE
- StudentDesk sidebar: Dashboard, Students, Exam Portal, Reports and Sign out.
- Dashboard quick actions are limited to Students, Exam Portal and Reports.
- Student register for Grades 6, 7 and 8, with user-created sections and bulk name entry.
- Student detail editing and class marks/homework marks workflows retained in the StudentDesk code.
- Exam Portal: separate class-wise workspaces for Classes 6, 7 and 8; upload text-based PDFs by class, subject and chapter; select subject/chapter scope; choose Easy/Medium/Hard/Mixed difficulty; set counts for 1-mark very short, 2-mark short and 4-mark long questions; calculate total questions and marks; generate and save papers; view history; reopen papers; show teacher answer key; download Word-compatible document; print/save as PDF.
- Reports: student distribution by grade and CSV export.

NOT YET READY UNTIL CONFIGURED/TESTED
- Supabase URL and anon/publishable key must be entered in config.js.
- schema.sql must be reviewed against the existing StudentDesk database and applied safely. Back up first; legacy rows with missing owner_id need review.
- AI_WORKER_URL must point to a deployed Cloudflare Worker configured with a Gemini API key. Question generation will not run until this is set.
- Text-based PDFs are supported by the browser PDF text extraction flow; scanned/image-only PDFs need OCR and may not extract usable text.
- This package has not been connected to or tested against the live StudentDesk Supabase project.
