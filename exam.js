/* StudentDesk Exam Portal - shared authenticated Supabase client */
(() => {
  const cfg = window.STUDENTDESK_CONFIG || {};
  const $ = (id) => document.getElementById(id);

  let db = null;
  let currentUser = null;
  let docsCache = [];
  let papersCache = [];
  let currentPaper = null;

  const escapeHtml = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (ch) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[ch],
    );

  const showMessage = (id, message, type = "") => {
    const el = $(id);
    if (el) {
      el.textContent = message;
      el.className = "message " + type;
    }
  };

  const toast = (message) => {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 2600);
  };

  function requireConfig() {
    if (!window.supabase?.createClient) {
      throw new Error("Supabase library did not load. Refresh the page.");
    }

    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
      throw new Error("Check your Supabase configuration in config.js.");
    }

    // Use the same client created by app.js.
    db = window.STUDENTDESK_SUPABASE;

    if (!db) {
      throw new Error(
        "StudentDesk Supabase client is not connected. Refresh and sign in again.",
      );
    }
  }

  async function verifySession() {
    if (!db) requireConfig();

    const {
      data: { session },
      error: sessionError,
    } = await db.auth.getSession();

    if (sessionError) throw sessionError;

    if (!session?.user) {
      currentUser = null;
      throw new Error("Your login session has expired. Please sign in again.");
    }

    const { data, error } = await db.auth.getUser();

    if (error) throw error;

    if (!data?.user?.id || data.user.id !== session.user.id) {
      throw new Error("Unable to verify your administrator account.");
    }

    currentUser = data.user;
    return currentUser;
  }

  const setView = (name) => {
    document.querySelectorAll(".exam-view").forEach((v) => {
      v.classList.add("hidden");
    });

    $(name + "View")?.classList.remove("hidden");

    document.querySelectorAll("[data-exam-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.examView === name);
    });

    const titles = {
      dashboard: "Overview",
      materials: "Upload PDF",
      generate: "Generate exam",
      history: "Exam history",
    };

    $("pageTitle").textContent = titles[name] || "Overview";

    if (name === "materials") loadDocuments();
    if (name === "history") loadPapers();
    if (name === "dashboard") loadRecent();
    if (name === "generate") loadGeneratorOptions();
  };

  async function extractPdfText(file) {
    if (!window.pdfjsLib) {
      throw new Error("PDF reader library did not load.");
    }

    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    const buffer = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;

    const pages = [];

    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      pages.push(content.items.map((x) => x.str).join(" "));
    }

    const text = pages
      .join("\n")
      .replace(/[ \t]+/g, " ")
      .trim();

    if (text.length < 80) {
      throw new Error(
        "Very little selectable text was found. This may be a scanned PDF. OCR is not enabled in this version.",
      );
    }

    return { text, pageCount: pdf.numPages };
  }

  async function uploadPdf(event) {
    event.preventDefault();

    try {
      await verifySession();
    } catch (err) {
      showMessage("uploadProgress", err.message, "error");
      return;
    }

    const file = $("pdfFile").files[0];
    if (!file) return;

    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      showMessage("uploadProgress", "Please choose a PDF file.", "error");
      return;
    }

    if (file.size > 25 * 1024 * 1024) {
      showMessage(
        "uploadProgress",
        "PDF is larger than 25 MB. Please compress it first.",
        "error",
      );
      return;
    }

    const cls = Number($("uploadClass").value);
    const subject = $("uploadSubject").value.trim();
    const chapter = $("uploadChapter").value.trim();
    const button = $("uploadForm").querySelector('button[type="submit"]');

    button.disabled = true;
    button.textContent = "Reading and uploading...";

    let uploadedPath = null;

    try {
      showMessage("uploadProgress", "Extracting PDF text in your browser...");

      const { text, pageCount } = await extractPdfText(file);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");

      const path = `${currentUser.id}/class-${cls}/${Date.now()}-${safeName}`;

      const { error: storageError } = await db.storage
        .from("exam-source-pdfs")
        .upload(path, file, {
          contentType: "application/pdf",
          upsert: false,
        });

      if (storageError) throw storageError;
      uploadedPath = path;

      const { data: doc, error: dbError } = await db
        .from("exam_documents")
        .insert({
          owner_id: currentUser.id,
          class_level: cls,
          subject_name: subject,
          chapter_name: chapter,
          file_name: file.name,
          storage_path: path,
          page_count: pageCount,
          extracted_text: text,
        })
        .select()
        .single();

      if (dbError) throw dbError;

      showMessage(
        "uploadProgress",
        `Uploaded successfully. ${pageCount} pages saved to Class ${cls} → ${subject} → ${chapter}.`,
        "success",
      );

      $("uploadForm").reset();
      await loadDocuments();
      await loadGeneratorOptions();
      toast("PDF added to your question bank.");
    } catch (err) {
      if (uploadedPath) {
        await db.storage.from("exam-source-pdfs").remove([uploadedPath]);
      }

      showMessage("uploadProgress", err.message || "Upload failed.", "error");
    } finally {
      button.disabled = false;
      button.textContent = "Upload and save PDF";
    }
  }

  async function loadDocuments() {
    const box = $("documentsList");
    if (!box) return;

    box.textContent = "Loading materials...";

    try {
      await verifySession();

      const { data, error } = await db
        .from("exam_documents")
        .select(
          "id,class_level,subject_name,chapter_name,file_name,page_count,created_at",
        )
        .order("created_at", { ascending: false });

      if (error) throw error;

      docsCache = data || [];

      if (!docsCache.length) {
        box.innerHTML =
          '<div class="empty-state">No PDFs uploaded yet. Upload your first class question collection above.</div>';
        return;
      }

      box.innerHTML = docsCache
        .map(
          (d) => `
        <div class="doc-row">
          <div>
            <div class="row-title">
              Class ${d.class_level} · ${escapeHtml(d.subject_name)} · ${escapeHtml(d.chapter_name)}
            </div>
            <div class="row-sub">
              ${escapeHtml(d.file_name)} · ${d.page_count || "?"} pages ·
              ${new Date(d.created_at).toLocaleDateString()}
            </div>
          </div>
          <div class="row-actions">
            <button class="mini-btn" data-delete-doc="${d.id}">Delete</button>
          </div>
        </div>
      `,
        )
        .join("");

      box.querySelectorAll("[data-delete-doc]").forEach((b) => {
        b.addEventListener("click", () => deleteDocument(b.dataset.deleteDoc));
      });
    } catch (err) {
      box.textContent = err.message;
    }
  }

  async function deleteDocument(id) {
    if (!confirm("Delete this PDF and its extracted source text?")) return;

    try {
      await verifySession();

      const { data: doc, error: readErr } = await db
        .from("exam_documents")
        .select("storage_path")
        .eq("id", id)
        .single();

      if (readErr) throw readErr;

      const { error } = await db.from("exam_documents").delete().eq("id", id);

      if (error) throw error;

      if (doc?.storage_path) {
        const { error: storageError } = await db.storage
          .from("exam-source-pdfs")
          .remove([doc.storage_path]);

        if (storageError) {
          toast(
            "PDF record deleted, but storage file could not be removed: " +
              storageError.message,
          );
        }
      }

      toast("PDF deleted.");
      await loadDocuments();
      await loadGeneratorOptions();
    } catch (err) {
      toast(err.message);
    }
  }

  async function loadGeneratorOptions() {
    if (!db) return;

    try {
      await verifySession();

      const cls = Number($("genClass").value);

      const { data, error } = await db
        .from("exam_documents")
        .select("class_level,subject_name,chapter_name")
        .eq("class_level", cls);

      if (error) throw error;

      docsCache = docsCache
        .filter((d) => d.class_level !== cls)
        .concat(data || []);

      const subjects = [
        ...new Set((data || []).map((x) => x.subject_name)),
      ].sort();
      const subject = $("genSubject").value;

      $("genSubject").innerHTML =
        '<option value="">All subjects</option>' +
        subjects.map((s) => `<option>${escapeHtml(s)}</option>`).join("");

      if (subjects.includes(subject)) $("genSubject").value = subject;

      updateChapterOptions();
    } catch (err) {
      showMessage("generateMessage", err.message, "error");
    }
  }

  function updateChapterOptions() {
    const cls = Number($("genClass").value);
    const subject = $("genSubject").value;

    const rows = docsCache.filter(
      (d) => d.class_level === cls && (!subject || d.subject_name === subject),
    );

    $("genChapter").innerHTML =
      '<option value="">All uploaded chapters</option>' +
      [...new Set(rows.map((d) => d.chapter_name))]
        .sort()
        .map((c) => `<option>${escapeHtml(c)}</option>`)
        .join("");
  }

  function updateMarks() {
    const v = Number($("veryShortCount").value) || 0;
    const s = Number($("shortCount").value) || 0;
    const l = Number($("longCount").value) || 0;

    $("totalQuestions").textContent = v + s + l;
    $("totalMarks").textContent = v + 2 * s + 4 * l;
  }

  async function generateExam(event) {
    event.preventDefault();

    const button = $("generateBtn");
    button.disabled = true;
    button.textContent = "Checking session...";

    try {
      // Verify the shared StudentDesk login before any database operation.
      await verifySession();

      const cls = Number($("genClass").value);
      const subject = $("genSubject").value;
      const chapter = $("genChapter").value;

      const counts = {
        very_short: Number($("veryShortCount").value) || 0,
        short: Number($("shortCount").value) || 0,
        long: Number($("longCount").value) || 0,
      };

      const total = counts.very_short + counts.short + counts.long;

      if (total < 1) {
        throw new Error("Enter at least one question.");
      }

      if (total > 60) {
        throw new Error(
          "For reliability, generate no more than 60 questions per paper.",
        );
      }

      let query = db
        .from("exam_documents")
        .select("id,class_level,subject_name,chapter_name,extracted_text")
        .eq("class_level", cls);

      if (subject) query = query.eq("subject_name", subject);
      if (chapter) query = query.eq("chapter_name", chapter);

      const { data: docs, error } = await query;

      if (error) {
        throw new Error(
          "Unable to read uploaded question bank: " + error.message,
        );
      }

      if (!docs?.length) {
        throw new Error(
          "No source PDFs found for this selection. Upload a PDF first.",
        );
      }

      const candidates = [];

      for (const doc of docs) {
        for (const q of extractQuestionCandidates(doc.extracted_text || "")) {
          const clean = q.replace(/\s+/g, " ").trim();
          if (clean.length < 8) continue;

          const normalized = clean.toLocaleLowerCase();
          if (candidates.some((x) => x.normalized === normalized)) continue;

          const marksMatch = clean.match(
            /(?:\[|\(|\b)(1|2|4)\s*(?:marks?|m)\s*(?:\]|\))?\s*$/i,
          );

          let type, marks;

          if (marksMatch) {
            marks = Number(marksMatch[1]);
            type = marks === 1 ? "very_short" : marks === 2 ? "short" : "long";
          } else {
            const words = clean.split(/\s+/).length;
            type = words <= 16 ? "very_short" : words <= 38 ? "short" : "long";
            marks = type === "very_short" ? 1 : type === "short" ? 2 : 4;
          }

          candidates.push({
            type,
            marks,
            question: clean.replace(
              /\s*(?:\[|\()\s*[124]\s*(?:marks?|m)\s*(?:\]|\))\s*$/i,
              "",
            ),
            answer: "",
            chapter: doc.chapter_name,
            normalized,
          });
        }
      }

      const expected = {
        very_short: counts.very_short,
        short: counts.short,
        long: counts.long,
      };

      const picked = [];

      for (const type of ["very_short", "short", "long"]) {
        const pool = candidates.filter((q) => q.type === type);

        if (pool.length < expected[type]) {
          throw new Error(
            `The PDFs contain only ${pool.length} usable ${type.replace("_", " ")} questions; ${expected[type]} requested. Reduce that count or upload more source questions. No questions will be invented.`,
          );
        }

        picked.push(...shuffle(pool).slice(0, expected[type]));
      }

      if (!picked.length) {
        throw new Error(
          "No usable questions could be extracted from the selected PDF.",
        );
      }

      button.textContent = "Saving examination paper...";
      showMessage(
        "generateMessage",
        "Selecting questions directly from your uploaded PDFs. No AI or external worker is used.",
      );

      const title = $("paperTitle").value.trim() || `Class ${cls} Examination`;

      const totalMarks = counts.very_short + 2 * counts.short + 4 * counts.long;

      // First database operation: save the paper header.
      const { data: paper, error: paperErr } = await db
        .from("exam_papers")
        .insert({
          owner_id: currentUser.id,
          class_level: cls,
          subject_name: subject || "All subjects",
          chapter_name: chapter || "All selected chapters",
          title,
          difficulty: $("difficulty").value,
          very_short_count: counts.very_short,
          short_count: counts.short,
          long_count: counts.long,
          total_marks: totalMarks,
          total_questions: picked.length,
        })
        .select()
        .single();

      if (paperErr) {
        throw new Error(
          "Could not save the exam_papers record: " + paperErr.message,
        );
      }

      const rows = picked.map((q, i) => ({
        owner_id: currentUser.id,
        paper_id: paper.id,
        question_text: q.question,
        question_type: q.type,
        marks: q.marks,
        answer_text: null,
        display_order: i + 1,
        source_chapter: q.chapter || chapter || null,
      }));

      // Second database operation: save the selected questions.
      const { error: qErr } = await db
        .from("exam_paper_questions")
        .insert(rows);

      if (qErr) {
        // Clean up the paper header if question insertion fails.
        const { error: cleanupError } = await db
          .from("exam_papers")
          .delete()
          .eq("id", paper.id);

        throw new Error(
          "The paper record was saved, but its questions could not be saved in exam_paper_questions: " +
            qErr.message +
            (cleanupError
              ? " Cleanup also failed: " + cleanupError.message
              : ""),
        );
      }

      currentPaper = { ...paper, questions: picked };
      renderPaper(currentPaper);

      showMessage(
        "generateMessage",
        "Paper generated from the uploaded PDF questions and saved successfully.",
        "success",
      );

      toast("Examination paper saved.");
    } catch (err) {
      showMessage(
        "generateMessage",
        err.message || "Paper generation failed.",
        "error",
      );
    } finally {
      button.disabled = false;
      button.textContent = "Generate examination paper";
    }
  }

  function extractQuestionCandidates(text) {
    const normalized = String(text || "")
      .replace(/\u00a0/g, " ")
      .replace(/[\r\t]+/g, " ")
      .replace(/\n+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();

    if (!normalized) return [];

    const pattern = /(?:^|\s)(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[.)、:-]\s+/gi;
    const hits = [];
    let m;

    while ((m = pattern.exec(normalized)) !== null) {
      hits.push({
        start: m.index + (m[0].length - m[0].trimStart().length),
        bodyStart: pattern.lastIndex,
        number: m[1],
      });
    }

    const out = [];

    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const end = i + 1 < hits.length ? hits[i + 1].start : normalized.length;

      let body = normalized.slice(h.bodyStart, end).trim();

      body = body
        .replace(
          /\s+(?:[A-Da-d][.)]|\([A-Da-d]\))\s+[^?]{1,100}(?=\s+(?:[A-Da-d][.)]|\([A-Da-d]\))|$)/g,
          " ",
        )
        .trim();

      if (body.length >= 8) out.push(body);
    }

    return out;
  }

  function shuffle(items) {
    const copy = items.slice();

    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }

    return copy;
  }

  function renderPaper(paper) {
    const questions = paper.questions || [];

    const sections = [
      ["very_short", "Section A: Very Short Answer Questions"],
      ["short", "Section B: Short Answer Questions"],
      ["long", "Section C: Long Answer Questions"],
    ];

    let number = 0;

    const sectionHtml = sections
      .map(([type, title]) => {
        const qs = questions.filter((q) => q.type === type);
        if (!qs.length) return "";

        const marks = qs[0].marks;

        return `
        <div class="paper-section">
          <h3>${title} (${qs.length} × ${marks} = ${qs.length * marks} marks)</h3>
          ${qs
            .map((q) => {
              number++;
              return `
              <div class="question">
                <span class="qnum">${number}.</span>
                <span>${escapeHtml(q.question)}</span>
                <span class="marks">[${q.marks}]</span>
              </div>`;
            })
            .join("")}
        </div>`;
      })
      .join("");

    const box = $("paperPreview");
    box.classList.remove("hidden");

    box.innerHTML = `
      <div class="panel-heading">
        <div>
          <h3>Generated paper</h3>
          <p class="muted">Saved in your examination history.</p>
        </div>
        <div class="row-actions">
          <button id="toggleAnswers" class="secondary">Show answer key</button>
          <button id="downloadPaper" class="secondary">Download Word</button>
          <button id="printPaper" class="primary">Print / PDF</button>
        </div>
      </div>
      <div id="paperPrintable">
        <div class="paper-head">
          <h2>${escapeHtml(paper.title)}</h2>
          <p>Class ${paper.class_level} · ${escapeHtml(paper.subject_name)} · ${escapeHtml(paper.chapter_name)}</p>
          <p>Time: __________ &nbsp;&nbsp; Full Marks: ${paper.total_marks}</p>
        </div>
        <p><b>Instructions:</b> Answer all questions. Marks are indicated alongside each question.</p>
        ${sectionHtml}
        <h3 style="text-align:right">Total: ${paper.total_marks} Marks</h3>
      </div>
      <div id="answerKey" class="hidden">
        <hr>
        <h2>Teacher Answer Key (answers only when included in the source PDF)</h2>
        ${questions
          .map(
            (q, i) => `
          <p><b>${i + 1}.</b> ${escapeHtml(q.answer || "No answer was extracted from the source PDF.")}</p>
        `,
          )
          .join("")}
      </div>`;

    $("printPaper").addEventListener("click", () => window.print());

    $("toggleAnswers").addEventListener("click", () => {
      const key = $("answerKey");
      key.classList.toggle("hidden");
      $("toggleAnswers").textContent = key.classList.contains("hidden")
        ? "Show answer key"
        : "Hide answer key";
    });

    $("downloadPaper").addEventListener("click", () => downloadWord(paper));

    box.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function downloadWord(paper) {
    const questions = paper.questions || [];

    const groups = [
      ["very_short", "Section A: Very Short Answer Questions"],
      ["short", "Section B: Short Answer Questions"],
      ["long", "Section C: Long Answer Questions"],
    ];

    let n = 0;

    let html = `
      <html><head><meta charset="utf-8"></head><body>
      <h1 style="text-align:center">${escapeHtml(paper.title)}</h1>
      <p>Class ${paper.class_level} | ${escapeHtml(paper.subject_name)} | ${escapeHtml(paper.chapter_name)}</p>
      <p>Time: __________ | Full Marks: ${paper.total_marks}</p>
      <p>Instructions: Answer all questions. Marks are indicated alongside each question.</p>`;

    for (const [type, title] of groups) {
      const qs = questions.filter((q) => q.type === type);
      if (!qs.length) continue;

      html += `<h3>${title}</h3><ol start="${n + 1}">`;

      for (const q of qs) {
        n++;
        html += `<li>${escapeHtml(q.question)} <b>[${q.marks}]</b></li>`;
      }

      html += "</ol>";
    }

    html += "</body></html>";

    const blob = new Blob(["\ufeff", html], {
      type: "application/msword",
    });

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");

    a.href = url;
    a.download = `Class-${paper.class_level}-Question-Paper.doc`;
    a.click();

    URL.revokeObjectURL(url);
  }

  async function loadPapers(target = "papersList") {
    const box = $(target);
    if (!box) return;

    box.textContent = "Loading papers...";

    try {
      await verifySession();

      const { data, error } = await db
        .from("exam_papers")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) throw error;

      papersCache = data || [];

      if (!papersCache.length) {
        box.innerHTML =
          '<div class="empty-state">No examination papers generated yet.</div>';
        return;
      }

      box.innerHTML = papersCache
        .map(
          (p) => `
        <div class="paper-row">
          <div>
            <div class="row-title">${escapeHtml(p.title)} · Class ${p.class_level}</div>
            <div class="row-sub">
              ${escapeHtml(p.subject_name)} · ${p.total_questions} questions ·
              ${p.total_marks} marks · ${new Date(p.created_at).toLocaleString()}
            </div>
          </div>
          <div class="row-actions">
            <button class="mini-btn" data-open-paper="${p.id}">Open</button>
          </div>
        </div>
      `,
        )
        .join("");

      box.querySelectorAll("[data-open-paper]").forEach((b) => {
        b.addEventListener("click", () => openPaper(b.dataset.openPaper));
      });
    } catch (err) {
      box.textContent = err.message;
    }
  }

  async function openPaper(id) {
    try {
      await verifySession();

      const { data: paper, error } = await db
        .from("exam_papers")
        .select("*")
        .eq("id", id)
        .single();

      if (error) throw error;

      const { data: qs, error: qErr } = await db
        .from("exam_paper_questions")
        .select("*")
        .eq("paper_id", id)
        .order("display_order");

      if (qErr) throw qErr;

      currentPaper = {
        ...paper,
        questions: (qs || []).map((q) => ({
          type: q.question_type,
          marks: q.marks,
          question: q.question_text,
          answer: q.answer_text,
          chapter: q.source_chapter,
        })),
      };

      setView("generate");
      renderPaper(currentPaper);
    } catch (err) {
      toast(err.message);
    }
  }

  async function loadRecent() {
    await loadPapers("recentPapers");
  }

  function bind() {
    document.querySelectorAll("[data-exam-view]").forEach((b) => {
      b.addEventListener("click", () => setView(b.dataset.examView));
    });

    document.querySelectorAll("[data-go]").forEach((b) => {
      b.addEventListener("click", () => setView(b.dataset.go));
    });

    document.querySelectorAll(".class-card").forEach((b) => {
      b.addEventListener("click", () => {
        $("genClass").value = b.dataset.class;
        setView("generate");
      });
    });

    $("uploadForm").addEventListener("submit", uploadPdf);
    $("refreshDocs").addEventListener("click", loadDocuments);
    $("genClass").addEventListener("change", loadGeneratorOptions);
    $("genSubject").addEventListener("change", updateChapterOptions);

    ["veryShortCount", "shortCount", "longCount"].forEach((id) => {
      $(id).addEventListener("input", updateMarks);
    });

    $("generateForm").addEventListener("submit", generateExam);
    $("refreshPapers").addEventListener("click", loadPapers);
  }

  async function initialize() {
    try {
      requireConfig();
      await verifySession();
      setView("dashboard");
    } catch (err) {
      const host = $("embeddedExamPortal");

      if (host) {
        host.insertAdjacentHTML(
          "afterbegin",
          `<div class="panel message error">${escapeHtml(err.message || "Unable to open Exam Portal.")}</div>`,
        );
      }
    }
  }

  window.StudentDeskExam = {
    open: () => {
      const host = $("content");
      if (!host) return;

      host.innerHTML = `
        <div id="embeddedExamPortal">
          <div class="exam-toolbar">
            <button class="secondary" data-exam-view="dashboard">Overview</button>
            <button class="secondary" data-exam-view="materials">Upload PDF</button>
            <button class="secondary" data-exam-view="generate">Generate exam</button>
            <button class="secondary" data-exam-view="history">Exam history</button>
          </div>

          <section id="dashboardView" class="exam-view">
            <div class="welcome-card">
              <div>
                <p class="eyebrow light">YOUR EXAM WORKSPACE</p>
                <h2>Prepare examinations in minutes.</h2>
                <p>Upload your class-wise source PDFs once, then generate fresh papers whenever you need them.</p>
              </div>
              <div class="welcome-icon">✦</div>
            </div>

            <div class="class-grid">
              <button class="class-card" data-class="6"><span>CLASS</span><strong>6</strong><small>Question bank</small></button>
              <button class="class-card" data-class="7"><span>CLASS</span><strong>7</strong><small>Question bank</small></button>
              <button class="class-card" data-class="8"><span>CLASS</span><strong>8</strong><small>Question bank</small></button>
            </div>

            <div class="panel">
              <div class="panel-heading">
                <div><h3>Recent examination papers</h3><p class="muted">Your latest generated papers</p></div>
                <button class="text-button" data-go="history">View all</button>
              </div>
              <div id="recentPapers" class="empty-state">No examination papers generated yet.</div>
            </div>
          </section>

          <section id="materialsView" class="exam-view hidden">
            <div class="panel">
              <div class="panel-heading">
                <div><h3>Upload source PDF</h3><p class="muted">Upload the complete question collection for each class, subject and chapter.</p></div>
              </div>
              <form id="uploadForm" class="form-grid">
                <label>Class
                  <select id="uploadClass" required>
                    <option value="6">Class 6</option>
                    <option value="7">Class 7</option>
                    <option value="8">Class 8</option>
                  </select>
                </label>
                <label>Subject<input id="uploadSubject" placeholder="e.g. Science" required maxlength="80"></label>
                <label>Chapter<input id="uploadChapter" placeholder="e.g. Chapter 1 - Our Environment" required maxlength="120"></label>
                <label class="file-field">
                  PDF file
                  <input id="pdfFile" type="file" accept="application/pdf,.pdf" required>
                  <small>PDF only. Text-based PDFs work best. Scanned PDFs need OCR before upload.</small>
                </label>
                <div class="full-row">
                  <button class="primary" type="submit">Upload and save PDF</button>
                </div>
              </form>
              <div id="uploadProgress" class="message" role="status"></div>
            </div>

            <div class="panel">
              <div class="panel-heading">
                <div><h3>Uploaded materials</h3><p class="muted">Saved PDFs are kept in your question bank.</p></div>
                <button id="refreshDocs" class="secondary">Refresh</button>
              </div>
              <div id="documentsList" class="empty-state">Loading materials...</div>
            </div>
          </section>

          <section id="generateView" class="exam-view hidden">
            <div class="panel">
              <div class="panel-heading">
                <div><h3>Build a question paper</h3><p class="muted">Choose the class, scope and exact number of questions.</p></div>
              </div>

              <form id="generateForm">
                <div class="form-grid">
                  <label>Class
                    <select id="genClass">
                      <option value="6">Class 6</option>
                      <option value="7">Class 7</option>
                      <option value="8">Class 8</option>
                    </select>
                  </label>
                  <label>Subject<select id="genSubject"><option value="">All subjects</option></select></label>
                  <label>Chapter scope<select id="genChapter"><option value="">All uploaded chapters</option></select></label>
                  <label>Difficulty
                    <select id="difficulty">
                      <option value="Mixed">Mixed</option>
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                    </select>
                  </label>
                  <label>Very short answer (1 mark)<input id="veryShortCount" type="number" min="0" max="100" value="6" required></label>
                  <label>Short answer (2 marks)<input id="shortCount" type="number" min="0" max="100" value="3" required></label>
                  <label>Long answer (4 marks)<input id="longCount" type="number" min="0" max="100" value="2" required></label>
                  <label>Paper title<input id="paperTitle" maxlength="120" placeholder="e.g. Monthly Assessment"></label>
                </div>

                <div class="marks-summary">
                  <div><span>Total questions</span><strong id="totalQuestions">11</strong></div>
                  <div><span>Total marks</span><strong id="totalMarks">20</strong></div>
                </div>

                <p class="hint">Questions are selected from uploaded PDF text only. No new questions are written.</p>
                <button id="generateBtn" class="primary" type="submit">Generate examination paper</button>
              </form>

              <div id="generateMessage" class="message" role="status"></div>
            </div>

            <div id="paperPreview" class="panel hidden"></div>
          </section>

          <section id="historyView" class="exam-view hidden">
            <div class="panel">
              <div class="panel-heading">
                <div><h3>Examination history</h3><p class="muted">Open, print or download previously generated papers.</p></div>
                <button id="refreshPapers" class="secondary">Refresh</button>
              </div>
              <div id="papersList" class="empty-state">Loading papers...</div>
            </div>
          </section>
        </div>`;

      bind();
      initialize();
    },
  };
})();
