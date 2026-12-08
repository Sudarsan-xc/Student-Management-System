const cfg = window.STUDENTDESK_CONFIG || {};
let sb,
  currentUser,
  activeView = "dashboard",
  editing = null;
let selectedGrade = "Grade 6",
  selectedSection = "",
  studentRows = [];

const $ = (id) => document.getElementById(id);

const modules = {
  students: {
    title: "Students",
    table: "students",
    fields: [
      ["student_no", "Admission / Student ID", "text", true],
      ["full_name", "Full name", "text", true],
      ["date_of_birth", "Date of birth", "date"],
      ["gender", "Gender", "select", false, ["Male", "Female", "Other"]],
      [
        "grade",
        "Grade",
        "select",
        true,
        Array.from({ length: 12 }, (_, i) => "Grade " + (i + 1)),
      ],
      ["section", "Section", "text"],
      ["admission_date", "Admission date", "date"],
      ["address", "Address", "textarea"],
      [
        "status",
        "Status",
        "select",
        false,
        ["Active", "Transferred", "Graduated", "Inactive"],
      ],
    ],
    cols: ["student_no", "full_name", "grade", "section", "status"],
  },
  guardians: {
    title: "Parents / Guardians",
    table: "guardians",
    fields: [
      ["student_id", "Student record ID", "text", true],
      ["name", "Parent / guardian name", "text", true],
      ["relationship", "Relationship", "text"],
      ["phone", "Phone number", "text"],
      ["email", "Email", "email"],
      ["address", "Address", "textarea"],
    ],
    cols: ["student_id", "name", "relationship", "phone", "email"],
  },
  attendance: {
    title: "Attendance",
    table: "attendance",
    fields: [
      ["student_id", "Student record ID", "text", true],
      ["attendance_date", "Date", "date", true],
      [
        "status",
        "Status",
        "select",
        true,
        ["Present", "Absent", "Late", "Leave"],
      ],
      ["remarks", "Remarks", "textarea"],
    ],
    cols: ["student_id", "attendance_date", "status", "remarks"],
  },
  exams: {
    title: "Examinations & Results",
    table: "exam_results",
    fields: [
      ["student_id", "Student record ID", "text", true],
      ["exam_name", "Examination", "text", true],
      ["subject", "Subject", "text", true],
      ["exam_date", "Exam date", "date"],
      ["full_marks", "Full marks", "number"],
      ["obtained_marks", "Obtained marks", "number", true],
      ["grade", "Grade / letter", "text"],
      ["remarks", "Remarks", "textarea"],
    ],
    cols: [
      "student_id",
      "exam_name",
      "subject",
      "obtained_marks",
      "full_marks",
      "grade",
    ],
  },
  fees: {
    title: "Fees & Payments",
    table: "fee_payments",
    fields: [
      ["student_id", "Student record ID", "text", true],
      ["fee_type", "Fee type", "text", true],
      ["amount", "Amount", "number", true],
      ["paid_amount", "Paid amount", "number"],
      ["due_date", "Due date", "date"],
      ["payment_date", "Payment date", "date"],
      [
        "payment_method",
        "Payment method",
        "select",
        false,
        ["Cash", "Bank transfer", "Mobile wallet", "Other"],
      ],
      [
        "status",
        "Status",
        "select",
        false,
        ["Paid", "Partially paid", "Pending", "Waived"],
      ],
      ["receipt_no", "Receipt number", "text"],
    ],
    cols: [
      "student_id",
      "fee_type",
      "amount",
      "paid_amount",
      "status",
      "payment_date",
    ],
  },
  documents: {
    title: "Documents & Certificates",
    table: "student_documents",
    fields: [
      ["student_id", "Student record ID", "text", true],
      ["title", "Document title", "text", true],
      [
        "document_type",
        "Document type",
        "select",
        false,
        [
          "Birth certificate",
          "Transfer certificate",
          "Marksheet",
          "Photo",
          "Other",
        ],
      ],
      ["file", "Upload file", "file", true],
      ["notes", "Notes", "textarea"],
    ],
    cols: ["student_id", "title", "document_type", "file_path", "created_at"],
  },
};

function toast(msg) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2600);
}

function ready() {
  return (
    cfg.SUPABASE_URL?.startsWith("https://") &&
    cfg.SUPABASE_ANON_KEY &&
    !cfg.SUPABASE_ANON_KEY.startsWith("YOUR_")
  );
}

async function init() {
  if (!ready()) {
    $("loginError").textContent =
      "Add your Supabase URL and anon/publishable key in config.js, then reload.";
    return;
  }

  try {
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

    // IMPORTANT: share this exact client with the Exam Portal.
    window.STUDENTDESK_SUPABASE = sb;

    const {
      data: { session },
      error,
    } = await sb.auth.getSession();
    if (error) throw error;

    if (session?.user) enter(session.user);
  } catch (error) {
    $("loginError").textContent =
      error.message || "Unable to check your sign-in session.";
  }

  sb.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT" || !session?.user) {
      showLogin();
      return;
    }

    const sameUser = currentUser?.id === session.user.id;
    const appIsHidden = $("appShell").classList.contains("hidden");

    if (!sameUser || appIsHidden) enter(session.user);
  });
}

function showLogin() {
  currentUser = null;
  $("loginScreen").classList.remove("hidden");
  $("appShell").classList.add("hidden");
}

function enter(user) {
  const isNewUser = !currentUser || currentUser.id !== user.id;
  const appIsHidden = $("appShell").classList.contains("hidden");

  currentUser = user;
  $("loginScreen").classList.add("hidden");
  $("appShell").classList.remove("hidden");
  $("adminEmail").textContent = user.email;

  if (isNewUser || appIsHidden) renderView("dashboard");
}

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("loginError").textContent = "";

  if (!sb) {
    $("loginError").textContent =
      "Supabase is not initialized. Refresh the page.";
    return;
  }

  const { error } = await sb.auth.signInWithPassword({
    email: $("email").value,
    password: $("password").value,
  });

  if (error) $("loginError").textContent = error.message;
});

$("signOut").onclick = async () => {
  if (sb) await sb.auth.signOut();
};

$("nav").addEventListener("click", (e) => {
  const b = e.target.closest("[data-view]");
  if (!b) return;

  document
    .querySelectorAll(".nav-item")
    .forEach((x) => x.classList.remove("active"));
  b.classList.add("active");
  renderView(b.dataset.view);
});

function esc(v) {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
}

async function count(table) {
  const { count, error } = await sb.from(table).select("*", {
    count: "exact",
    head: true,
  });
  return error ? "—" : count;
}

async function renderView(view) {
  activeView = view;

  const names = {
    dashboard: "Dashboard",
    reports: "Reports",
    examPortal: "Exam Portal",
    ...Object.fromEntries(
      Object.entries(modules).map(([k, v]) => [k, v.title]),
    ),
  };

  $("pageTitle").textContent = names[view] || "Dashboard";

  if (view === "examPortal") {
    window.StudentDeskExam.open();
    return;
  }

  if (view === "dashboard") {
    const s = await count("students");

    $("content").innerHTML = `
      <div class="welcome">
        <h3>Good day, Administrator</h3>
        <p class="muted">Manage your student records and prepare class-wise examinations from one workspace.</p>
      </div>
      <div class="stats">
        <div class="stat">
          <div class="label">Total students</div>
          <div class="value">${s}</div>
          <div class="hint">Registered student profiles</div>
        </div>
        <div class="stat">
          <div class="label">Exam Portal</div>
          <div class="value">Classes 6–8</div>
          <div class="hint">Upload question PDFs and generate papers</div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Workspace</h3></div>
        <div class="quick-grid">
          <button class="quick" data-quick="students">
            <b>Students</b><span>Manage class lists, sections and homework marks</span>
          </button>
          <button class="quick" data-quick="examPortal">
            <b>Exam Portal</b><span>Upload source PDFs and generate examination papers</span>
          </button>
          <button class="quick" data-quick="reports">
            <b>Reports</b><span>View student distribution and export records</span>
          </button>
        </div>
      </div>`;

    $("content")
      .querySelectorAll("[data-quick]")
      .forEach((b) => {
        b.onclick = () => {
          const target = b.dataset.quick;
          if (target === "examPortal") renderView(target);
          else document.querySelector(`[data-view="${target}"]`)?.click();
        };
      });
    return;
  }

  if (view === "reports") {
    await renderReports();
    return;
  }

  if (!modules[view]) return;
  if (view === "students") {
    await renderStudents();
    return;
  }

  await renderModule(view);
}

async function renderStudents() {
  const { data: sections, error: sectionError } = await sb
    .from("grade_sections")
    .select("*")
    .order("grade")
    .order("section_name");

  if (sectionError) {
    $("content").innerHTML = `
      <div class="panel">
        <h3>Class setup needs one database update</h3>
        <p>${esc(sectionError.message)}</p>
        <p>Run the updated schema.sql in Supabase SQL Editor, then reload.</p>
      </div>`;
    return;
  }

  const grades = [6, 7, 8].map((n) => `Grade ${n}`);
  if (!grades.includes(selectedGrade)) selectedGrade = "Grade 6";

  const gradeSections = (sections || []).filter(
    (s) => s.grade === selectedGrade,
  );
  if (!gradeSections.some((s) => s.section_name === selectedSection)) {
    selectedSection = gradeSections[0]?.section_name || "";
  }

  const { data: rows, error } = await sb
    .from("students")
    .select("*")
    .eq("grade", selectedGrade)
    .order("full_name");

  if (error) {
    $("content").innerHTML = `<div class="panel">${esc(error.message)}</div>`;
    return;
  }

  studentRows = rows || [];
  const shown = studentRows.filter(
    (s) => !selectedSection || s.section === selectedSection,
  );

  $("content").innerHTML = `
    <div class="panel">
      <div class="class-toolbar">
        <div>
          <h3>Class register</h3>
          <p class="muted small-text">Choose a grade, create your own sections, and manage each class separately.</p>
        </div>
        <button class="secondary" id="addSection">+ Create section</button>
      </div>
      <div class="grade-tabs">
        ${grades.map((g) => `<button class="grade-tab ${g === selectedGrade ? "active" : ""}" data-grade="${g}">${g}</button>`).join("")}
      </div>
      <div class="section-tabs">
        ${gradeSections.map((s) => `<button class="section-tab ${s.section_name === selectedSection ? "active" : ""}" data-section="${esc(s.section_name)}">${esc(s.section_name)}</button>`).join("")}
        <button class="section-tab all ${!selectedSection ? "active" : ""}" data-section="">All students</button>
      </div>
      <div class="class-toolbar second">
        <div>
          <b>${esc(selectedGrade)}${selectedSection ? " · " + esc(selectedSection) : ""}</b>
          <p class="muted small-text">${shown.length} students</p>
        </div>
        <div class="toolbar">
          <input class="search" id="studentSearch" placeholder="Search names...">
          <button class="secondary" id="bulkEntry">+ Add names</button>
          <button class="primary" id="addStudent">+ Student details</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Student ID</th><th>Full name</th><th>Grade</th><th>Section</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody id="studentRows"></tbody>
        </table>
      </div>
    </div>
    <div class="panel">
      <div class="class-toolbar">
        <div>
          <h3>Class marks</h3>
          <p class="muted small-text">Enter and update subject marks for students in this class using the examinations module.</p>
        </div>
        <button class="primary" id="openMarks">Open marks management</button>
      </div>
    </div>`;

  const paint = (q = "") => {
    const list = shown.filter(
      (s) =>
        !q ||
        s.full_name.toLowerCase().includes(q.toLowerCase()) ||
        String(s.student_no || "")
          .toLowerCase()
          .includes(q.toLowerCase()),
    );

    $("studentRows").innerHTML = list.length
      ? list
          .map(
            (s) => `
        <tr>
          <td>${esc(s.student_no)}</td>
          <td>${esc(s.full_name)}</td>
          <td>${esc(s.grade)}</td>
          <td>${esc(s.section || "—")}</td>
          <td>${esc(s.status || "Active")}</td>
          <td><div class="actions"><button class="table-btn" data-student-edit="${s.id}">Details</button></div></td>
        </tr>`,
          )
          .join("")
      : `<tr><td class="empty" colspan="6">No students in this section yet. Use Add names to enter a list.</td></tr>`;

    $("studentRows")
      .querySelectorAll("[data-student-edit]")
      .forEach((b) => {
        b.onclick = () =>
          openForm(
            "students",
            studentRows.find((s) => String(s.id) === b.dataset.studentEdit),
          );
      });
  };

  paint();
  $("studentSearch").oninput = (e) => paint(e.target.value);

  $("content")
    .querySelectorAll("[data-grade]")
    .forEach((b) => {
      b.onclick = () => {
        selectedGrade = b.dataset.grade;
        selectedSection = "";
        renderStudents();
      };
    });

  $("content")
    .querySelectorAll("[data-section]")
    .forEach((b) => {
      b.onclick = () => {
        selectedSection = b.dataset.section;
        renderStudents();
      };
    });

  $("addSection").onclick = async () => {
    const name = prompt(`Enter a section name for ${selectedGrade}:`);
    if (!name || !name.trim()) return;

    const { error } = await sb.from("grade_sections").insert({
      grade: selectedGrade,
      section_name: name.trim(),
    });

    if (error) {
      toast(error.message);
      return;
    }

    selectedSection = name.trim();
    toast("Section created");
    renderStudents();
  };

  $("bulkEntry").onclick = () => openBulkEntry();

  $("addStudent").onclick = () => {
    openForm("students");
    setTimeout(() => {
      const f = $("formFields");
      const g = f.querySelector('[name="grade"]');
      if (g) g.value = selectedGrade;
      const s = f.querySelector('[name="section"]');
      if (s) s.value = selectedSection;
    }, 0);
  };

  $("openMarks").onclick = () => renderClassMarks();
}

async function renderClassMarks() {
  const { data: students, error } = await sb
    .from("students")
    .select("id,student_no,full_name,grade,section")
    .eq("grade", selectedGrade)
    .order("full_name");

  if (error) {
    toast(error.message);
    return;
  }

  const list = (students || []).filter(
    (s) => !selectedSection || s.section === selectedSection,
  );

  $("pageTitle").textContent = `${selectedGrade} Marks`;

  $("content").innerHTML = `
    <div class="panel">
      <div class="class-toolbar">
        <div>
          <h3>${esc(selectedGrade)}${selectedSection ? " · " + esc(selectedSection) : ""} — Marks entry</h3>
          <p class="muted small-text">Enter an examination and subject, then add marks for students in this class.</p>
        </div>
        <button class="secondary" id="backClass">← Back to class</button>
      </div>
      <form id="classMarksForm">
        <div class="form-grid">
          <label>Examination<input name="exam_name" required placeholder="First Term"></label>
          <label>Subject<input name="subject" required placeholder="Mathematics"></label>
          <label>Exam date<input name="exam_date" type="date"></label>
          <label>Full marks<input name="full_marks" type="number" min="0" step="0.01" required></label>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Student ID</th><th>Obtained marks</th></tr></thead>
            <tbody>
              ${list
                .map(
                  (st) => `
                <tr>
                  <td>${esc(st.full_name)}</td>
                  <td>${esc(st.student_no)}</td>
                  <td><input class="mark-input" type="number" min="0" step="0.01" name="mark_${st.id}" placeholder="Marks" required></td>
                </tr>`,
                )
                .join("")}
            </tbody>
          </table>
        </div>
        <div class="dialog-actions">
          <button class="primary" type="submit" ${list.length ? "" : "disabled"}>Save marks for ${list.length} students</button>
        </div>
      </form>
    </div>
    <div class="panel"><h3>Previously entered marks</h3><div id="previousMarks" class="muted small-text">Loading...</div></div>`;

  $("backClass").onclick = () => {
    $("pageTitle").textContent = "Students";
    renderStudents();
  };

  $("classMarksForm").onsubmit = async (e) => {
    e.preventDefault();

    const fd = new FormData(e.target);
    const exam = fd.get("exam_name");
    const subject = fd.get("subject");
    const full = Number(fd.get("full_marks"));
    const date = fd.get("exam_date") || null;

    const payload = list.map((st) => ({
      student_id: st.id,
      exam_name: exam,
      subject,
      exam_date: date,
      full_marks: full,
      obtained_marks: Number(fd.get("mark_" + st.id)),
    }));

    if (payload.some((x) => x.obtained_marks > x.full_marks)) {
      toast("Obtained marks cannot exceed full marks");
      return;
    }

    const { error } = await sb.from("exam_results").insert(payload);
    if (error) {
      toast(error.message);
      return;
    }

    toast("Class marks saved");
    renderClassMarks();
  };

  const ids = list.map((x) => x.id);
  if (!ids.length) {
    $("previousMarks").textContent = "No students in this section yet.";
    return;
  }

  const { data: marks, error: markErr } = await sb
    .from("exam_results")
    .select("*")
    .in("student_id", ids)
    .order("created_at", { ascending: false })
    .limit(300);

  $("previousMarks").innerHTML = markErr
    ? esc(markErr.message)
    : (marks || []).length
      ? `<div class="table-wrap"><table>
          <thead><tr><th>Student</th><th>Exam</th><th>Subject</th><th>Marks</th><th>Full marks</th></tr></thead>
          <tbody>${marks
            .map(
              (m) => `
            <tr>
              <td>${esc(list.find((st) => st.id === m.student_id)?.full_name || "Student")}</td>
              <td>${esc(m.exam_name)}</td>
              <td>${esc(m.subject)}</td>
              <td>${esc(m.obtained_marks)}</td>
              <td>${esc(m.full_marks)}</td>
            </tr>`,
            )
            .join("")}</tbody>
        </table></div>`
      : "No marks entered for this class yet.";
}

function openBulkEntry() {
  const existing = document.getElementById("bulkDialog");
  if (existing) existing.remove();

  const d = document.createElement("dialog");
  d.id = "bulkDialog";
  d.innerHTML = `
    <form method="dialog" id="bulkForm">
      <div class="dialog-head">
        <div><p class="eyebrow">BULK STUDENT ENTRY</p><h3>Add names to ${esc(selectedGrade)}</h3></div>
        <button type="button" class="icon-btn" id="bulkClose">✕</button>
      </div>
      <label>Student names
        <textarea id="bulkNames" rows="10" placeholder="Enter one student name per line" required></textarea>
      </label>
      <p class="muted small-text">One student per line. Student IDs will be generated automatically. You can complete personal details later.</p>
      <div class="dialog-actions">
        <button type="button" class="secondary" id="bulkCancel">Cancel</button>
        <button class="primary" type="submit">Add all students</button>
      </div>
    </form>`;

  document.body.appendChild(d);
  d.showModal();

  const close = () => d.close();
  d.querySelector("#bulkClose").onclick = d.querySelector(
    "#bulkCancel",
  ).onclick = close;

  d.querySelector("#bulkForm").onsubmit = async (e) => {
    e.preventDefault();

    const names = d
      .querySelector("#bulkNames")
      .value.split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean);

    if (!names.length) return;

    const stamp = Date.now().toString(36).toUpperCase();

    const payload = names.map((name, i) => ({
      student_no: `SD-${stamp}-${i + 1}`,
      full_name: name,
      grade: selectedGrade,
      section: selectedSection || null,
      status: "Active",
    }));

    const { error } = await sb.from("students").insert(payload);

    if (error) {
      toast(error.message);
      return;
    }

    d.close();
    toast(`${names.length} students added`);
    renderStudents();
  };
}

async function renderModule(key) {
  const m = modules[key];

  $("content").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <div><h3>${m.title}</h3><p class="muted small-text">Create, search, update and remove records.</p></div>
        <div class="toolbar">
          <input class="search" id="searchBox" placeholder="Search records...">
          <button class="primary" id="addRecord">+ Add record</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr>${m.cols.map((c) => `<th>${c.replaceAll("_", " ")}</th>`).join("")}<th>Actions</th></tr></thead>
          <tbody id="rows"><tr><td class="empty" colspan="${m.cols.length + 1}">Loading records...</td></tr></tbody>
        </table>
      </div>
    </div>`;

  $("addRecord").onclick = () => openForm(key);
  $("searchBox").oninput = (e) => loadRows(key, e.target.value);
  await loadRows(key);
}

async function loadRows(key, query = "") {
  const m = modules[key];

  const { data, error } = await sb
    .from(m.table)
    .select("*")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    $("rows").innerHTML = `
      <tr><td colspan="${m.cols.length + 1}" class="empty">
        ${esc(error.message)}<br>Check that schema.sql has been run.
      </td></tr>`;
    return;
  }

  const filtered = (data || []).filter(
    (r) =>
      !query ||
      Object.values(r).some((v) =>
        String(v ?? "")
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
  );

  $("rows").innerHTML = filtered.length
    ? filtered
        .map(
          (r) => `
      <tr>
        ${m.cols.map((c) => `<td>${esc(c === "file_path" ? r[c] || "" : r[c])}</td>`).join("")}
        <td><div class="actions">
          <button class="table-btn" data-edit="${r.id}">Edit</button>
          <button class="table-btn delete" data-del="${r.id}">Delete</button>
        </div></td>
      </tr>`,
        )
        .join("")
    : `<tr><td class="empty" colspan="${m.cols.length + 1}">No records found. Add your first record.</td></tr>`;

  $("rows")
    .querySelectorAll("[data-edit]")
    .forEach((b) => {
      b.onclick = () =>
        openForm(
          key,
          data.find((r) => String(r.id) === b.dataset.edit),
        );
    });

  $("rows")
    .querySelectorAll("[data-del]")
    .forEach((b) => {
      b.onclick = () => removeRecord(key, b.dataset.del);
    });
}

function openForm(key, row = null) {
  const m = modules[key];
  editing = row?.id ?? null;

  $("dialogTitle").textContent =
    (row ? "Edit " : "Add ") + m.title.toLowerCase();
  $("formFields").innerHTML = "";

  m.fields.forEach(([name, label, type, required, opts]) => {
    const wrap = document.createElement("label");

    if (type === "textarea") {
      wrap.innerHTML = `${label}<textarea name="${name}" ${required ? "required" : ""}>${esc(row?.[name] || "")}</textarea>`;
    } else if (type === "select") {
      wrap.innerHTML = `${label}<select name="${name}" ${required ? "required" : ""}>
        <option value="">Select...</option>
        ${opts.map((o) => `<option ${row?.[name] === o ? "selected" : ""}>${esc(o)}</option>`).join("")}
      </select>`;
    } else if (type === "file") {
      wrap.innerHTML = `${label}<input name="${name}" type="file" ${required && !row ? "required" : ""} accept=".pdf,.jpg,.jpeg,.png,.doc,.docx">`;
      wrap.className = "wide";
      if (row?.file_path)
        wrap.innerHTML += `<small class="muted">Current file: ${esc(row.file_path)}</small>`;
    } else {
      wrap.innerHTML = `${label}<input name="${name}" type="${type}" value="${esc(row?.[name] || "")}" ${required && !row ? "required" : ""} ${type === "number" ? 'step="0.01"' : ""}>`;
    }

    $("formFields").appendChild(wrap);
  });

  if (key === "students") {
    const panel = document.createElement("div");
    panel.className = "wide homework-panel";
    panel.id = "homeworkPanel";

    panel.innerHTML = row
      ? `
        <div class="homework-head">
          <div><h3>Regular Homework Marks</h3><p class="muted small-text">Record homework marks for this student throughout the school year.</p></div>
        </div>
        <div class="homework-form">
          <div class="form-grid">
            <label>Date<input id="hwDate" type="date" value="${new Date().toISOString().slice(0, 10)}"></label>
            <label>Subject<input id="hwSubject" placeholder="e.g. Mathematics" required></label>
            <label>Homework / Topic<input id="hwTitle" placeholder="e.g. Chapter 3 exercises" required></label>
            <label>Total marks<input id="hwFull" type="number" min="0" step="0.01" value="10" required></label>
            <label>Obtained marks<input id="hwObtained" type="number" min="0" step="0.01" required></label>
            <label class="wide">Remarks<textarea id="hwRemarks" rows="2" placeholder="Optional remarks"></textarea></label>
          </div>
          <div class="dialog-actions">
            <button type="button" class="secondary" id="hwReset">Clear</button>
            <button type="button" class="primary" id="hwSave">Save homework marks</button>
          </div>
        </div>
        <div id="homeworkHistory" class="homework-history muted small-text">Loading homework history...</div>`
      : `<div class="notice"><b>Regular Homework Marks</b><br>Save this student's details first. Then open Details again to add and track regular homework marks.</div>`;

    $("formFields").appendChild(panel);
  }

  $("recordDialog").showModal();

  if (key === "students" && row) setupHomework(row.id);
}

async function setupHomework(studentId) {
  const panel = $("homeworkPanel");
  if (!panel) return;

  const reset = () => {
    window.editingHomeworkId = null;
    ["hwSubject", "hwTitle", "hwRemarks"].forEach((id) => ($(id).value = ""));
    $("hwDate").value = new Date().toISOString().slice(0, 10);
    $("hwFull").value = "10";
    $("hwObtained").value = "";
    $("hwSave").textContent = "Save homework marks";
  };

  $("hwReset").onclick = reset;

  $("hwSave").onclick = async () => {
    const full = Number($("hwFull").value);
    const obtained = Number($("hwObtained").value);

    if (
      !$("hwSubject").value.trim() ||
      !$("hwTitle").value.trim() ||
      !$("hwDate").value ||
      $("hwObtained").value === "" ||
      $("hwFull").value === ""
    ) {
      toast("Complete the date, subject, homework and marks fields");
      return;
    }

    if (full < 0 || obtained < 0 || obtained > full) {
      toast("Obtained marks must be between 0 and total marks");
      return;
    }

    const record = {
      student_id: studentId,
      homework_date: $("hwDate").value,
      subject: $("hwSubject").value.trim(),
      homework_title: $("hwTitle").value.trim(),
      full_marks: full,
      obtained_marks: obtained,
      remarks: $("hwRemarks").value.trim() || null,
    };

    const result = window.editingHomeworkId
      ? await sb
          .from("homework_marks")
          .update(record)
          .eq("id", window.editingHomeworkId)
      : await sb.from("homework_marks").insert(record);

    if (result.error) {
      toast(result.error.message);
      return;
    }

    toast("Homework marks saved");
    reset();
    await loadHomework(studentId);
  };

  await loadHomework(studentId);
}

async function loadHomework(studentId) {
  const box = $("homeworkHistory");
  if (!box) return;

  const { data, error } = await sb
    .from("homework_marks")
    .select("*")
    .eq("student_id", studentId)
    .order("homework_date", { ascending: false })
    .limit(100);

  if (error) {
    box.innerHTML = `${esc(error.message)}<p>Run the updated schema.sql in Supabase SQL Editor, then reopen this student.</p>`;
    return;
  }

  box.innerHTML = (data || []).length
    ? `<h4>Homework history (${data.length})</h4>
      <div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Subject</th><th>Homework</th><th>Marks</th><th>Remarks</th><th>Actions</th></tr></thead>
        <tbody>
          ${data
            .map(
              (h) => `
            <tr>
              <td>${esc(h.homework_date)}</td>
              <td>${esc(h.subject)}</td>
              <td>${esc(h.homework_title)}</td>
              <td>${esc(h.obtained_marks)} / ${esc(h.full_marks)}</td>
              <td>${esc(h.remarks || "—")}</td>
              <td>
                <button type="button" class="table-btn" data-hw-edit="${h.id}">Edit</button>
                <button type="button" class="table-btn delete" data-hw-delete="${h.id}">Delete</button>
              </td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table></div>`
    : "<p>No homework marks recorded yet.</p>";

  box.querySelectorAll("[data-hw-edit]").forEach((b) => {
    b.onclick = () => {
      const h = data.find((x) => String(x.id) === b.dataset.hwEdit);
      window.editingHomeworkId = h.id;
      $("hwDate").value = h.homework_date;
      $("hwSubject").value = h.subject;
      $("hwTitle").value = h.homework_title;
      $("hwFull").value = h.full_marks;
      $("hwObtained").value = h.obtained_marks;
      $("hwRemarks").value = h.remarks || "";
      $("hwSave").textContent = "Update homework marks";
      $("hwDate").scrollIntoView({ block: "nearest" });
    };
  });

  box.querySelectorAll("[data-hw-delete]").forEach((b) => {
    b.onclick = async () => {
      if (!confirm("Delete this homework mark?")) return;

      const { error } = await sb
        .from("homework_marks")
        .delete()
        .eq("id", b.dataset.hwDelete);

      if (error) toast(error.message);
      else {
        toast("Homework mark deleted");
        loadHomework(studentId);
      }
    };
  });
}

async function removeRecord(key, id) {
  if (!confirm("Delete this record? This cannot be undone.")) return;

  const { error } = await sb.from(modules[key].table).delete().eq("id", id);

  if (error) toast(error.message);
  else {
    toast("Record deleted");
    loadRows(key);
  }
}

$("closeDialog").onclick = $("cancelDialog").onclick = () =>
  $("recordDialog").close();

$("recordForm").addEventListener("submit", async (e) => {
  e.preventDefault();

  const key = activeView;
  const m = modules[key];
  const fd = new FormData(e.target);
  const record = {};

  for (const f of m.fields) {
    const [name, , type] = f;
    if (type === "file") continue;
    const val = fd.get(name);
    record[name] = val === "" ? null : val;
  }

  if (key === "documents") {
    const file = fd.get("file");

    if (file && file.size) {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${currentUser.id}/${Date.now()}_${safe}`;

      const { error: upErr } = await sb.storage
        .from("student-documents")
        .upload(path, file, { upsert: false });

      if (upErr) {
        toast(upErr.message);
        return;
      }

      record.file_path = path;
    }
  }

  let result;

  if (editing) {
    result = await sb.from(m.table).update(record).eq("id", editing);
  } else {
    result = await sb.from(m.table).insert(record);
  }

  if (result.error) {
    toast(result.error.message);
    return;
  }

  $("recordDialog").close();
  toast("Record saved successfully");

  if (key === "students") renderStudents();
  else renderModule(key);
});

async function renderReports() {
  const [students, attendance, exams, fees] = await Promise.all(
    ["students", "attendance", "exam_results", "fee_payments"].map((t) =>
      sb.from(t).select("*").limit(1000),
    ),
  );

  if ([students, attendance, exams, fees].some((x) => x.error)) {
    $("content").innerHTML =
      '<div class="panel">Unable to load reports. Check database setup and permissions.</div>';
    return;
  }

  const byGrade = {};
  (students.data || []).forEach((s) => {
    byGrade[s.grade] = (byGrade[s.grade] || 0) + 1;
  });

  $("content").innerHTML = `
    <div class="panel">
      <div class="panel-head">
        <h3>Student distribution by grade</h3>
        <button class="secondary" id="exportStudents">Export student CSV</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Grade</th><th>Students</th></tr></thead>
          <tbody>
            ${Array.from(
              { length: 12 },
              (_, i) => `
              <tr><td>Grade ${i + 1}</td><td>${byGrade["Grade " + (i + 1)] || 0}</td></tr>
            `,
            ).join("")}
          </tbody>
        </table>
      </div>
    </div>
    <div class="panel">
      <h3>Record totals</h3>
      <p class="muted">
        Attendance: ${(attendance.data || []).length} ·
        Examination results: ${(exams.data || []).length} ·
        Fee entries: ${(fees.data || []).length}
      </p>
    </div>`;

  $("exportStudents").onclick = () => {
    const rows = students.data || [];
    const cols = modules.students.cols;

    const csv = [
      cols.join(","),
      ...rows.map((r) =>
        cols
          .map((c) => '"' + String(r[c] ?? "").replaceAll('"', '""') + '"')
          .join(","),
      ),
    ].join("\n");

    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "students.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };
}

init();
