# StudentDesk — Student Record Management System

A lightweight, mobile-first static web app designed for GitHub Pages, using Supabase for administrator authentication, database and private document storage. The login screen is shown before the application workspace.

## Included modules
- Mandatory administrator sign-in before dashboard access
- No public registration in the intended setup
- Dashboard overview
- Student profiles and Grades 1–12
- Parent / guardian records
- Attendance
- Examination marks and results
- Fees and payment records
- Document metadata and private file upload
- Grade-wise report and student CSV export

## 1. Create the Supabase project
Use your existing Supabase account, but create a **separate project** for StudentDesk so it does not share MacroDesk's database.

## 2. Create the database
In the new project, open SQL Editor and run all of `supabase/schema.sql`.

## 3. Create the administrator login
In Supabase Dashboard → Authentication → Users, create your own user.
In Authentication → Settings / Sign In, disable public sign-ups. Use the manually created account to sign in.

## 4. Configure the website
Open `config.js` and replace:
- `YOUR_SUPABASE_PROJECT_URL` with Project URL
- `YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY` with the anon / publishable key

Never put the `service_role` or secret key in this project. The website is public static code; security is enforced by Supabase Auth and Row Level Security.

## 5. Deploy to GitHub Pages
1. Create a new GitHub repository, e.g. `student-record-management`.
2. Upload all files and folders from this project (keep `supabase/schema.sql`).
3. Open repository Settings → Pages.
4. Under Build and deployment, choose **Deploy from a branch**.
5. Select `main` and `/ (root)`, then Save.
6. Wait for GitHub Pages to publish the site.

Your site will be available at `https://YOUR-GITHUB-USERNAME.github.io/student-record-management/`.

## Important notes before real student data
- This is an initial working foundation, not a complete school ERP.
- Student IDs entered in related modules are currently stored as text; enter the exact student record ID consistently. A future iteration should replace this with searchable student selectors and database foreign keys.
- The document module uploads private files, but this starter does not yet provide a secure file-preview/download control or delete uploaded objects when a document row is deleted.
- Test with dummy data first. Verify that signed-out visitors cannot read any records and that your administrator can access their own records.
- Follow applicable privacy, consent, retention and backup requirements for student data.
- Free-tier quotas and availability can change; check Supabase's current plan limits.

## Mobile and low-resource design
- Responsive layout for phones, tablets and laptops; phones/tablets use a horizontally scrollable bottom navigation.
- Uses system fonts instead of downloading web fonts.
- No realtime subscriptions, polling, timers, service workers, web workers, or background refresh loops.
- Data is fetched only when opening a module or dashboard.
- No autoplay media, heavy animation, or always-running assistant.
- Like any authenticated web app, Supabase may refresh a session token when needed while the page is open.

These are implementation choices to minimize unnecessary resource use; actual RAM, CPU and battery consumption depends on the browser, device and network and has not been benchmarked on your phone yet.


## Class-wise student register update
The Students area now has Grade 6, Grade 7 and Grade 8 views, administrator-defined section names, bulk name entry (one name per line), and individual student detail editing. Student IDs are generated automatically for bulk entries. Run the updated `schema.sql` in Supabase SQL Editor once to create `grade_sections` and ensure authenticated table grants. Existing student records are not deleted.
