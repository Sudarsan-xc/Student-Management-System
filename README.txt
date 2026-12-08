STUDENTDESK - SINGLE ROOT FOLDER UPDATE

Upload these files directly into the ROOT of your existing GitHub Pages repository:
index.html, app.js, exam.js, styles.css, config.js, schema.sql.

There is no exam-portal folder and no separate website. Exam Portal opens inside StudentDesk after the administrator signs in.

config.js contains the StudentDesk Supabase URL and publishable key you supplied. No AI Worker, Gemini, Cloudflare, or AI deployment is used.

IMPORTANT: Back up your repository first. Preserve your existing Supabase data. Do not run schema.sql again if the required tables and storage buckets have already been created successfully. If tables for the Exam Portal have not been created, review schema.sql and run the needed additions in the SAME StudentDesk Supabase project; do not drop existing tables.

PDF extraction runs in the browser using PDF.js. Text-based PDFs are supported. Scanned/image-only PDFs need OCR before upload. Review extracted questions and mark categories before printing. Question categories are estimated from explicit marks where available, otherwise from question length.
