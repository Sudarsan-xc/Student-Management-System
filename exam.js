/* StudentDesk Exam Portal
   Questions are extracted directly from uploaded PDFs.
   No PDF page images are added to generated papers.
*/
(() => {
  const cfg = window.STUDENTDESK_CONFIG || {};
  const $ = id => document.getElementById(id);
  const supabaseLib = window.supabase;

  let db, currentUser, docsCache = [], papersCache = [], currentPaper = null;

  const escapeHtml = value =>
    String(value ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;",
      '"': "&quot;", "'": "&#39;"
    }[ch]));

  const showMessage = (id, message, type = "") => {
    const el = $(id);
    if (el) {
      el.textContent = message;
      el.className = "message " + type;
    }
  };

  const toast = message => {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 2600);
  };

  const requireConfig = () => {
    if (!supabaseLib?.createClient) {
      throw new Error("Supabase library did not load. Refresh the page.");
    }

    if (
      !cfg.SUPABASE_URL ||
      !cfg.SUPABASE_ANON_KEY ||
      cfg.SUPABASE_ANON_KEY.includes("PASTE_")
    ) {
      throw new Error("Add your existing Supabase anon/publishable key in config.js.");
    }

    db = supabaseLib.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_ANON_KEY
    );
  };

  const setView = name => {
    document.querySelectorAll(".exam-view").forEach(v =>
      v.classList.add("hidden")
    );

    $(name + "View")?.classList.remove("hidden");

    document.querySelectorAll("[data-exam-view]").forEach(b =>
      b.classList.toggle("active", b.dataset.examView === name)
    );

    const titles = {
      dashboard: "Overview",
      materials: "Upload PDF",
      generate: "Generate exam",
      history: "Exam history"
    };

    if ($("pageTitle")) {
      $("pageTitle").textContent = titles[name] || "Overview";
    }

    if (name === "materials") loadDocuments();
    if (name === "history") loadPapers();
    if (name === "dashboard") loadRecent();
    if (name === "generate") loadGeneratorOptions();
  };

  // --------------------------------------------------
  // PDF TEXT EXTRACTION AND OCR
  // --------------------------------------------------

  async function extractPdfText(file, onProgress = () => {}, ocrEveryPage = false) {
    if (!window.pdfjsLib) {
      throw new Error("PDF reader library did not load.");
    }

    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

    const buffer = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;

    const pages = new Array(pdf.numPages);
    const needsOcr = [];

    for (let n = 1; n <= pdf.numPages; n++) {
      onProgress(`Reading PDF text: page ${n} of ${pdf.numPages}...`);

      const page = await pdf.getPage(n);
      const content = await page.getTextContent();

      const pageText = content.items
        .map(item => item.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      pages[n - 1] = pageText;

      const wordCount = pageText
        ? pageText.split(/\s+/).filter(Boolean).length
        : 0;

      if (ocrEveryPage || pageText.length < 100 || wordCount < 16) {
        needsOcr.push(n);
      }

      page.cleanup?.();
    }

    let ocrUsed = false;

    if (needsOcr.length) {
      if (!window.Tesseract?.createWorker) {
        throw new Error(
          "OCR engine could not load. Check your internet connection and reload StudentDesk."
        );
      }

      onProgress("Starting English OCR...");

      let worker;

      try {
        worker = await window.Tesseract.createWorker("eng", 1, {
          logger: message => {
            if (message.status === "recognizing text") {
              const pct = Math.round((message.progress || 0) * 100);
              onProgress(`OCR recognizing text... ${pct}%`);
            }
          }
        });

        for (let i = 0; i < needsOcr.length; i++) {
          const pageNumber = needsOcr[i];

          onProgress(
            `OCR page ${i + 1} of ${needsOcr.length}...`
          );

          const page = await pdf.getPage(pageNumber);
          const baseViewport = page.getViewport({ scale: 1 });

          const scale = Math.min(
            2,
            1800 / Math.max(baseViewport.width, baseViewport.height)
          );

          const viewport = page.getViewport({
            scale: Math.max(1.35, scale)
          });

          const canvas = document.createElement("canvas");
          const context = canvas.getContext("2d", {
            willReadFrequently: true
          });

          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);

          await page.render({
            canvasContext: context,
            viewport
          }).promise;

          const result = await worker.recognize(canvas);
          const ocrText = String(result?.data?.text || "")
            .replace(/\r/g, "\n")
            .trim();

          const existingText = pages[pageNumber - 1] || "";

          if (ocrEveryPage && existingText) {
            const normalizedExisting = existingText
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, " ")
              .trim();

            const additions = ocrText
              .split(/\n+/)
              .map(line => line.trim())
              .filter(line => {
                const normalizedLine = line
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, " ")
                  .trim();

                return (
                  normalizedLine.length > 3 &&
                  !normalizedExisting.includes(normalizedLine)
                );
              });

            pages[pageNumber - 1] =
              [existingText, ...additions].join("\n").trim();
          } else {
            pages[pageNumber - 1] =
              ocrText.replace(/\s+/g, " ").trim() || existingText;
          }

          canvas.width = 0;
          canvas.height = 0;
          page.cleanup?.();
          ocrUsed = true;
        }
      } finally {
        if (worker) await worker.terminate();
      }
    }

    const text = pages
      .map((pageText, index) => `[Page ${index + 1}]\n${pageText || ""}`)
      .join("\n")
      .trim();

    if (text.replace(/\[Page \d+\]/g, "").trim().length < 80) {
      throw new Error(
        "Not enough readable text was found, even after OCR. Check the PDF quality."
      );
    }

    return {
      text,
      pageCount: pdf.numPages,
      ocrUsed,
      ocrPageCount: needsOcr.length
    };
  }

  // --------------------------------------------------
  // UPLOAD PDF
  // --------------------------------------------------

  async function uploadPdf(event) {
    event.preventDefault();

    if (!db || !currentUser) {
      showMessage(
        "uploadProgress",
        "Your StudentDesk session is not ready. Please sign in again.",
        "error"
      );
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
      showMessage("uploadProgress", "PDF is larger than 25 MB.", "error");
      return;
    }

    const cls = Number($("uploadClass").value);
    const subject = $("uploadSubject").value.trim();
    const chapter = $("uploadChapter").value.trim();
    const ocrEveryPage = Boolean($("ocrEveryPage")?.checked);

    const button = $("uploadForm").querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = "Reading and uploading...";

    try {
      const result = await extractPdfText(
        file,
        message => showMessage("uploadProgress", message),
        ocrEveryPage
      );

      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");

      const path =
        `${currentUser.id}/class-${cls}/${Date.now()}-${safeName}`;

      const { error: storageError } = await db.storage
        .from("exam-source-pdfs")
        .upload(path, file, {
          contentType: "application/pdf",
          upsert: false
        });

      if (storageError) throw storageError;

      const { error: dbError } = await db
        .from("exam_documents")
        .insert({
          owner_id: currentUser.id,
          class_level: cls,
          subject_name: subject,
          chapter_name: chapter,
          file_name: file.name,
          storage_path: path,
          page_count: result.pageCount,
          extracted_text: result.text
        });

      if (dbError) {
        await db.storage.from("exam-source-pdfs").remove([path]);
        throw dbError;
      }

      showMessage(
        "uploadProgress",
        `Uploaded successfully. ${result.pageCount} pages saved. ${
          result.ocrUsed
            ? `OCR processed ${result.ocrPageCount} page(s).`
            : "Selectable PDF text extracted."
        }`,
        "success"
      );

      $("uploadForm").reset();
      await loadDocuments();
      await loadGeneratorOptions();
      toast("PDF added to your question bank.");

    } catch (err) {
      showMessage(
        "uploadProgress",
        err.message || "Upload failed.",
        "error"
      );
    } finally {
      button.disabled = false;
      button.textContent = "Upload and save PDF";
    }
  }

  // --------------------------------------------------
  // DOCUMENT LIST
  // --------------------------------------------------

  async function loadDocuments() {
    const box = $("documentsList");
    box.textContent = "Loading materials...";

    const { data, error } = await db
      .from("exam_documents")
      .select("id,class_level,subject_name,chapter_name,file_name,page_count,created_at")
      .order("created_at", { ascending: false });

    if (error) {
      box.textContent = error.message;
      return;
    }

    docsCache = data || [];

    if (!docsCache.length) {
      box.innerHTML =
        '<div class="empty-state">No PDFs uploaded yet.</div>';
      return;
    }

    box.innerHTML = docsCache.map(d => `
      <div class="doc-row">
        <div>
          <div class="row-title">
            Class ${d.class_level} · ${escapeHtml(d.subject_name)} · ${escapeHtml(d.chapter_name)}
          </div>
          <div class="row-sub">
            ${escapeHtml(d.file_name)} · ${d.page_count || "?"} pages
          </div>
        </div>
        <div class="row-actions">
          <button class="mini-btn" data-delete-doc="${d.id}">Delete</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-delete-doc]").forEach(button => {
      button.addEventListener("click", () =>
        deleteDocument(button.dataset.deleteDoc)
      );
    });
  }

  async function deleteDocument(id) {
    if (!confirm("Delete this PDF and its extracted source text?")) return;

    const { data: doc, error: readErr } = await db
      .from("exam_documents")
      .select("storage_path")
      .eq("id", id)
      .single();

    if (readErr) {
      toast(readErr.message);
      return;
    }

    const { error } = await db
      .from("exam_documents")
      .delete()
      .eq("id", id);

    if (error) {
      toast(error.message);
      return;
    }

    if (doc?.storage_path) {
      await db.storage.from("exam-source-pdfs").remove([doc.storage_path]);
    }

    toast("PDF deleted.");
    loadDocuments();
    loadGeneratorOptions();
  }

  // --------------------------------------------------
  // GENERATOR OPTIONS
  // --------------------------------------------------

  async function loadGeneratorOptions() {
    const cls = Number($("genClass").value);

    const { data, error } = await db
      .from("exam_documents")
      .select("class_level,subject_name,chapter_name")
      .eq("class_level", cls);

    if (error) return;

    docsCache = docsCache
      .filter(d => d.class_level !== cls)
      .concat(data || []);

    const subjects = [
      ...new Set((data || []).map(x => x.subject_name))
    ].sort();

    const previousSubject = $("genSubject").value;

    $("genSubject").innerHTML =
      '<option value="">All subjects</option>' +
      subjects.map(s =>
        `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`
      ).join("");

    if (subjects.includes(previousSubject)) {
      $("genSubject").value = previousSubject;
    }

    updateChapterOptions();
  }

  function updateChapterOptions() {
    const cls = Number($("genClass").value);
    const subject = $("genSubject").value;

    const rows = docsCache.filter(d =>
      d.class_level === cls &&
      (!subject || d.subject_name === subject)
    );

    const chapters = [
      ...new Set(rows.map(d => d.chapter_name))
    ].sort();

    $("genChapter").innerHTML =
      '<option value="">All uploaded chapters</option>' +
      chapters.map(c =>
        `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`
      ).join("");
  }

  function updateMarks() {
    const v = Number($("veryShortCount").value) || 0;
    const s = Number($("shortCount").value) || 0;
    const l = Number($("longCount").value) || 0;

    $("totalQuestions").textContent = v + s + l;
    $("totalMarks").textContent = v + 2 * s + 4 * l;
  }

  // --------------------------------------------------
  // QUESTION EXTRACTION
  // --------------------------------------------------

  function extractQuestionCandidates(text) {
    const source = String(text || "");

    const pageBlocks = [
      ...source.matchAll(
        /\[Page\s+(\d+)\]([\s\S]*?)(?=\[Page\s+\d+\]|$)/gi
      )
    ];

    const blocks = pageBlocks.length
      ? pageBlocks.map(m => ({
          page: Number(m[1]),
          text: m[2]
        }))
      : [{ page: null, text: source }];

    const output = [];
    let activeType = null;
    let foundHeadings = false;

    const headingRegex =
      /\b(very\s+short|short|long)\s+(?:answer\s+)?questions?\b/gi;

    for (const block of blocks) {
      const normalized = String(block.text || "")
        .replace(/\u00a0/g, " ")
        .replace(/[\r\t]+/g, " ")
        .replace(/\n+/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();

      if (!normalized) continue;

      const headings = [];
      let match;

      while ((match = headingRegex.exec(normalized)) !== null) {
        const label = match[1].toLowerCase().replace(/\s+/g, " ");

        headings.push({
          start: match.index,
          end: headingRegex.lastIndex,
          type:
            label === "very short"
              ? "very_short"
              : label === "short"
              ? "short"
              : "long"
        });
      }

      if (headings.length) foundHeadings = true;

      let cursor = 0;

      for (const heading of headings) {
        if (activeType) {
          splitLetterQuestions(
            normalized.slice(cursor, heading.start),
            activeType,
            block.page,
            output
          );
        }

        activeType = heading.type;
        cursor = heading.end;
      }

      if (activeType) {
        splitLetterQuestions(
          normalized.slice(cursor),
          activeType,
          block.page,
          output
        );
      }
    }

    // If headings were found, use the category headings rather than
    // guessing the question category from the question's length.
    if (foundHeadings) return output;

    // Fallback for PDFs that use numbered questions without section headings.
    for (const block of blocks) {
      const normalized = String(block.text || "")
        .replace(/\u00a0/g, " ")
        .replace(/[\r\t]+/g, " ")
        .replace(/\n+/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();

      const pattern =
        /(?:^|\s)(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[.)、:-]\s+/gi;

      const hits = [];
      let match;

      while ((match = pattern.exec(normalized)) !== null) {
        hits.push({
          start: match.index + (match[0].length - match[0].trimStart().length),
          bodyStart: pattern.lastIndex
        });
      }

      for (let i = 0; i < hits.length; i++) {
        const hit = hits[i];
        const end = i + 1 < hits.length
          ? hits[i + 1].start
          : normalized.length;

        const body = normalized.slice(hit.bodyStart, end).trim();

        if (body.length >= 8) {
          output.push({
            text: body,
            page: block.page,
            type: null
          });
        }
      }
    }

    return output;
  }

  function splitLetterQuestions(segment, type, page, output) {
    if (!segment) return;

    // Remove a standalone section number left before the next heading.
    segment = segment.replace(/\s+\d{1,2}\.\s*$/, " ").trim();

    // Recognize lettered subquestions such as a., b., c), etc.
    // Requiring an uppercase question beginning avoids splitting
    // ordinary phrases such as "e.g. examples".
    const marker =
      /(?:^|\s)([a-z])\s*[.)]\s+(?=[A-Z])/g;

    const hits = [];
    let match;

    while ((match = marker.exec(segment)) !== null) {
      const prefix =
        match[0].length - match[0].trimStart().length;

      hits.push({
        start: match.index + prefix,
        bodyStart: marker.lastIndex
      });
    }

    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const end = i + 1 < hits.length
        ? hits[i + 1].start
        : segment.length;

      const body = segment
        .slice(hit.bodyStart, end)
        .replace(/\s+/g, " ")
        .trim();

      if (body.length >= 8) {
        output.push({
          text: body,
          page,
          type
        });
      }
    }
  }

  function shuffle(items) {
    const copy = items.slice();

    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }

    return copy;
  }

  // --------------------------------------------------
  // GENERATE EXAMINATION PAPER
  // --------------------------------------------------

  async function generateExam(event) {
    event.preventDefault();

    if (!db || !currentUser) {
      showMessage(
        "generateMessage",
        "Your StudentDesk session is not ready. Please sign in again.",
        "error"
      );
      return;
    }

    const cls = Number($("genClass").value);
    const subject = $("genSubject").value;
    const chapter = $("genChapter").value;

    const counts = {
      very_short: Number($("veryShortCount").value) || 0,
      short: Number($("shortCount").value) || 0,
      long: Number($("longCount").value) || 0
    };

    const total =
      counts.very_short + counts.short + counts.long;

    if (total < 1) {
      showMessage("generateMessage", "Enter at least one question.", "error");
      return;
    }

    if (total > 60) {
      showMessage("generateMessage", "Generate no more than 60 questions per paper.", "error");
      return;
    }

    let query = db
      .from("exam_documents")
      .select("id,class_level,subject_name,chapter_name,extracted_text,storage_path")
      .eq("class_level", cls);

    if (subject) query = query.eq("subject_name", subject);
    if (chapter) query = query.eq("chapter_name", chapter);

    const { data: docs, error } = await query;

    if (error) {
      showMessage("generateMessage", error.message, "error");
      return;
    }

    if (!docs?.length) {
      showMessage("generateMessage", "No source PDFs found for this selection.", "error");
      return;
    }

    const candidates = [];

    for (const doc of docs) {
      const extracted = extractQuestionCandidates(doc.extracted_text || "");

      for (const candidate of extracted) {
        const clean = candidate.text
          .replace(/\s+/g, " ")
          .trim();

        if (clean.length < 8) continue;

        const normalized = clean.toLowerCase();

        if (candidates.some(x => x.normalized === normalized)) {
          continue;
        }

        const marksMatch = clean.match(
          /(?:\[|\(|\b)(1|2|4)\s*(?:marks?|m)\s*(?:\]|\))?\s*$/i
        );

        let type = candidate.type;
        let marks;

        if (type) {
          marks =
            type === "very_short" ? 1 :
            type === "short" ? 2 : 4;
        } else if (marksMatch) {
          marks = Number(marksMatch[1]);
          type =
            marks === 1 ? "very_short" :
            marks === 2 ? "short" : "long";
        } else {
          const words = clean.split(/\s+/).length;

          type =
            words <= 16 ? "very_short" :
            words <= 38 ? "short" : "long";

          marks =
            type === "very_short" ? 1 :
            type === "short" ? 2 : 4;
        }

        candidates.push({
          type,
          marks,
          question: clean.replace(
            /\s*(?:\[|\()\s*[124]\s*(?:marks?|m)\s*(?:\]|\))\s*$/i,
            ""
          ),
          answer: "",
          chapter: doc.chapter_name,
          normalized,
          sourcePage: candidate.page
        });
      }
    }

    const expected = {
      very_short: counts.very_short,
      short: counts.short,
      long: counts.long
    };

    const picked = [];

    for (const type of ["very_short", "short", "long"]) {
      const pool = candidates.filter(q => q.type === type);

      if (pool.length < expected[type]) {
        showMessage(
          "generateMessage",
          `The PDFs contain only ${pool.length} usable ${type.replace("_", " ")} questions; ${expected[type]} requested. Check the PDF section headings and extracted text, or reduce the requested count. No questions will be invented.`,
          "error"
        );
        return;
      }

      picked.push(
        ...shuffle(pool).slice(0, expected[type])
      );
    }

    if (!picked.length) {
      showMessage(
        "generateMessage",
        "No questions could be extracted. Check the uploaded PDF text.",
        "error"
      );
      return;
    }

    const button = $("generateBtn");
    button.disabled = true;
    button.textContent = "Preparing paper...";

    showMessage(
      "generateMessage",
      "Selecting questions directly from your uploaded PDFs."
    );

    try {
      const title =
        $("paperTitle").value.trim() ||
        `Class ${cls} Examination`;

      const totalMarks =
        counts.very_short +
        2 * counts.short +
        4 * counts.long;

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
          total_questions: picked.length
        })
        .select()
        .single();

      if (paperErr) throw paperErr;

      const rows = picked.map((q, i) => ({
        owner_id: currentUser.id,
        paper_id: paper.id,
        question_text: q.question,
        question_type: q.type,
        marks: q.marks,
        answer_text: null,
        display_order: i + 1,
        source_chapter: q.chapter || chapter || null
      }));

      const { error: qErr } = await db
        .from("exam_paper_questions")
        .insert(rows);

      if (qErr) {
        await db.from("exam_papers").delete().eq("id", paper.id);
        throw qErr;
      }

      currentPaper = {
        ...paper,
        questions: picked
      };

      renderPaper(currentPaper);

      showMessage(
        "generateMessage",
        "Paper generated and saved successfully.",
        "success"
      );

      toast("Examination paper saved.");

    } catch (err) {
      showMessage(
        "generateMessage",
        err.message || "Paper generation failed.",
        "error"
      );
    } finally {
      button.disabled = false;
      button.textContent = "Generate examination paper";
    }
  }

  // --------------------------------------------------
  // DISPLAY PAPER - TEXT ONLY, NO PDF IMAGES
  // --------------------------------------------------

  function renderPaper(paper) {
    const questions = paper.questions || [];

    const sections = [
      ["very_short", "Section A: Very Short Answer Questions"],
      ["short", "Section B: Short Answer Questions"],
      ["long", "Section C: Long Answer Questions"]
    ];

    let number = 0;

    const sectionHtml = sections.map(([type, title]) => {
      const qs = questions.filter(q => q.type === type);

      if (!qs.length) return "";

      const marks = type === "very_short" ? 1 :
        type === "short" ? 2 : 4;

      return `
        <div class="paper-section">
          <h3>
            ${title} (${qs.length} × ${marks} = ${qs.length * marks} marks)
          </h3>

          ${qs.map(q => {
            number++;

            return `
              <div class="question">
                <span class="qnum">${number}.</span>
                <span>${escapeHtml(q.question)}</span>
                <span class="marks">[${q.marks} mark${q.marks === 1 ? "" : "s"}]</span>
              </div>
            `;
          }).join("")}
        </div>
      `;
    }).join("");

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
          <p>
            Class ${paper.class_level} ·
            ${escapeHtml(paper.subject_name)} ·
            ${escapeHtml(paper.chapter_name)}
          </p>
          <p>Time: __________ &nbsp;&nbsp; Full Marks: ${paper.total_marks}</p>
        </div>

        <p>
          <b>Instructions:</b>
          Answer all questions. Marks are indicated alongside each question.
        </p>

        ${sectionHtml}

        <h3 style="text-align:right">
          Total: ${paper.total_marks} Marks
        </h3>
      </div>

      <div id="answerKey" class="hidden">
        <hr>
        <h2>Teacher Answer Key</h2>
        ${questions.map((q, i) => `
          <p>
            <b>${i + 1}.</b>
            ${escapeHtml(q.answer || "No answer was extracted from the source PDF.")}
          </p>
        `).join("")}
      </div>
    `;

    $("printPaper").addEventListener("click", () => window.print());

    $("toggleAnswers").addEventListener("click", () => {
      const key = $("answerKey");
      key.classList.toggle("hidden");

      $("toggleAnswers").textContent =
        key.classList.contains("hidden")
          ? "Show answer key"
          : "Hide answer key";
    });

    $("downloadPaper").addEventListener("click", () =>
      downloadWord(paper)
    );

    box.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  // --------------------------------------------------
  // WORD DOWNLOAD - TEXT ONLY
  // --------------------------------------------------

  function downloadWord(paper) {
    const questions = paper.questions || [];

    const groups = [
      ["very_short", "Section A: Very Short Answer Questions"],
      ["short", "Section B: Short Answer Questions"],
      ["long", "Section C: Long Answer Questions"]
    ];

    let number = 0;

    let html = `
      <html>
      <head>
        <meta charset="utf-8">
      </head>
      <body>
        <h1 style="text-align:center">
          ${escapeHtml(paper.title)}
        </h1>

        <p>
          Class ${paper.class_level} |
          ${escapeHtml(paper.subject_name)} |
          ${escapeHtml(paper.chapter_name)}
        </p>

        <p>Time: __________ | Full Marks: ${paper.total_marks}</p>

        <p>
          Instructions: Answer all questions.
          Marks are indicated alongside each question.
        </p>
    `;

    for (const [type, title] of groups) {
      const qs = questions.filter(q => q.type === type);

      if (!qs.length) continue;

      const marks = type === "very_short" ? 1 :
        type === "short" ? 2 : 4;

      html += `
        <h3>
          ${title} (${qs.length} × ${marks} = ${qs.length * marks} marks)
        </h3>
        <ol start="${number + 1}">
      `;

      for (const q of qs) {
        number++;

        html += `
          <li>
            ${escapeHtml(q.question)}
            <b>[${q.marks} mark${q.marks === 1 ? "" : "s"}]</b>
          </li>
        `;
      }

      html += "</ol>";
    }

    html += `
      <h3>Total: ${paper.total_marks} Marks</h3>
      </body>
      </html>
    `;

    const blob = new Blob(
      ["\ufeff", html],
      { type: "application/msword" }
    );

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");

    a.href = url;
    a.download = `Class-${paper.class_level}-Question-Paper.doc`;
    a.click();

    URL.revokeObjectURL(url);
  }

  // --------------------------------------------------
  // EXAM HISTORY
  // --------------------------------------------------

  async function loadPapers(target = "papersList") {
    const box = $(target);
    if (!box) return;

    box.textContent = "Loading papers...";

    const { data, error } = await db
      .from("exam_papers")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      box.textContent = error.message;
      return;
    }

    papersCache = data || [];

    if (!papersCache.length) {
      box.innerHTML =
        '<div class="empty-state">No examination papers generated yet.</div>';
      return;
    }

    box.innerHTML = papersCache.map(p => `
      <div class="paper-row">
        <div>
          <div class="row-title">
            ${escapeHtml(p.title)} · Class ${p.class_level}
          </div>
          <div class="row-sub">
            ${escapeHtml(p.subject_name)} ·
            ${p.total_questions} questions ·
            ${p.total_marks} marks
          </div>
        </div>

        <div class="row-actions">
          <button class="mini-btn" data-open-paper="${p.id}">
            Open
          </button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-open-paper]").forEach(button => {
      button.addEventListener("click", () =>
        openPaper(button.dataset.openPaper)
      );
    });
  }

  async function openPaper(id) {
    const { data: paper, error } = await db
      .from("exam_papers")
      .select("*")
      .eq("id", id)
      .single();

    if (error) {
      toast(error.message);
      return;
    }

    const { data: qs, error: qErr } = await db
      .from("exam_paper_questions")
      .select("*")
      .eq("paper_id", id)
      .order("display_order");

    if (qErr) {
      toast(qErr.message);
      return;
    }

    currentPaper = {
      ...paper,
      questions: (qs || []).map(q => ({
        type: q.question_type,
        marks: q.marks,
        question: q.question_text,
        answer: q.answer_text,
        chapter: q.source_chapter
      }))
    };

    setView("generate");
    renderPaper(currentPaper);
  }

  async function loadRecent() {
    await loadPapers("recentPapers");
  }

  // --------------------------------------------------
  // BIND EVENTS
  // --------------------------------------------------

  function bind() {
    document.querySelectorAll("[data-exam-view]").forEach(button =>
      button.addEventListener("click", () =>
        setView(button.dataset.examView)
      )
    );

    document.querySelectorAll("[data-go]").forEach(button =>
      button.addEventListener("click", () =>
        setView(button.dataset.go)
      )
    );

    document.querySelectorAll(".class-card").forEach(button =>
      button.addEventListener("click", () => {
        $("genClass").value = button.dataset.class;
        setView("generate");
      })
    );

    $("uploadForm").addEventListener("submit", uploadPdf);
    $("refreshDocs").addEventListener("click", loadDocuments);
    $("genClass").addEventListener("change", loadGeneratorOptions);
    $("genSubject").addEventListener("change", updateChapterOptions);

    ["veryShortCount", "shortCount", "longCount"].forEach(id =>
      $(id).addEventListener("input", updateMarks)
    );

    $("generateForm").addEventListener("submit", generateExam);
    $("refreshPapers").addEventListener("click", loadPapers);
  }

  // --------------------------------------------------
  // INITIALIZE
  // --------------------------------------------------

  async function initialize() {
    try {
      requireConfig();

      const {
        data: { session },
        error
      } = await db.auth.getSession();

      if (error) throw error;

      if (!session?.user) {
        throw new Error(
          "Your StudentDesk session was not found. Please sign in again."
        );
      }

      currentUser = session.user;
      setView("dashboard");

    } catch (err) {
      const host = $("embeddedExamPortal");

      if (host) {
        host.insertAdjacentHTML(
          "afterbegin",
          `<div class="panel message error">
            ${escapeHtml(err.message || "Unable to open Exam Portal.")}
          </div>`
        );
      }
    }
  }

  // --------------------------------------------------
  // EXAM PORTAL HTML
  // --------------------------------------------------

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
                <p>Upload class-wise source PDFs and generate examination papers.</p>
              </div>
              <div class="welcome-icon">✦</div>
            </div>

            <div class="class-grid">
              <button class="class-card" data-class="6">
                <span>CLASS</span><strong>6</strong><small>Question bank</small>
              </button>
              <button class="class-card" data-class="7">
                <span>CLASS</span><strong>7</strong><small>Question bank</small>
              </button>
              <button class="class-card" data-class="8">
                <span>CLASS</span><strong>8</strong><small>Question bank</small>
              </button>
            </div>

            <div class="panel">
              <div class="panel-heading">
                <div>
                  <h3>Recent examination papers</h3>
                  <p class="muted">Your latest generated papers</p>
                </div>
                <button class="text-button" data-go="history">View all</button>
              </div>
              <div id="recentPapers" class="empty-state">
                No examination papers generated yet.
              </div>
            </div>
          </section>

          <section id="materialsView" class="exam-view hidden">
            <div class="panel">
              <div class="panel-heading">
                <div>
                  <h3>Upload source PDF</h3>
                  <p class="muted">Upload the question collection for each class, subject and chapter.</p>
                </div>
              </div>

              <form id="uploadForm" class="form-grid">
                <label>
                  Class
                  <select id="uploadClass" required>
                    <option value="6">Class 6</option>
                    <option value="7">Class 7</option>
                    <option value="8">Class 8</option>
                  </select>
                </label>

                <label>
                  Subject
                  <input id="uploadSubject" placeholder="e.g. Science" required maxlength="80">
                </label>

                <label>
                  Chapter
                  <input id="uploadChapter" placeholder="e.g. Chapter 1" required maxlength="120">
                </label>

                <label class="file-field">
                  PDF file
                  <input id="pdfFile" type="file" accept="application/pdf,.pdf" required>
                  <small>
                    Text PDFs and scanned PDFs are supported.
                    Questions are extracted as text. PDF page images are not displayed in generated papers.
                  </small>
                </label>

                <label class="full-row" style="display:flex;align-items:flex-start;gap:10px;font-weight:500">
                  <input id="ocrEveryPage" type="checkbox" style="width:auto;margin-top:4px">
                  <span>
                    Run OCR on every page.
                    <small style="display:block;font-weight:400">
                      Use this for mixed PDFs containing text and image-based questions.
                    </small>
                  </span>
                </label>

                <div class="full-row">
                  <button class="primary" type="submit">Upload and save PDF</button>
                </div>
              </form>

              <div id="uploadProgress" class="message" role="status"></div>
            </div>

            <div class="panel">
              <div class="panel-heading">
                <div>
                  <h3>Uploaded materials</h3>
                  <p class="muted">Saved PDFs are kept in your question bank.</p>
                </div>
                <button id="refreshDocs" class="secondary">Refresh</button>
              </div>
              <div id="documentsList" class="empty-state">Loading materials...</div>
            </div>
          </section>

          <section id="generateView" class="exam-view hidden">
            <div class="panel">
              <div class="panel-heading">
                <div>
                  <h3>Build a question paper</h3>
                  <p class="muted">Choose the class, scope and number of questions.</p>
                </div>
              </div>

              <form id="generateForm">
                <div class="form-grid">

                  <label>
                    Class
                    <select id="genClass">
                      <option value="6">Class 6</option>
                      <option value="7">Class 7</option>
                      <option value="8">Class 8</option>
                    </select>
                  </label>

                  <label>
                    Subject
                    <select id="genSubject">
                      <option value="">All subjects</option>
                    </select>
                  </label>

                  <label>
                    Chapter scope
                    <select id="genChapter">
                      <option value="">All uploaded chapters</option>
                    </select>
                  </label>

                  <label>
                    Difficulty
                    <select id="difficulty">
                      <option value="Mixed">Mixed</option>
                      <option value="Easy">Easy</option>
                      <option value="Medium">Medium</option>
                      <option value="Hard">Hard</option>
                    </select>
                  </label>

                  <label>
                    Very Short (1 mark each)
                    <input id="veryShortCount" type="number" min="0" max="100" value="6" required>
                  </label>

                  <label>
                    Short (2 marks each)
                    <input id="shortCount" type="number" min="0" max="100" value="3" required>
                  </label>

                  <label>
                    Long (4 marks each)
                    <input id="longCount" type="number" min="0" max="100" value="2" required>
                  </label>

                  <label>
                    Paper title
                    <input id="paperTitle" maxlength="120" placeholder="e.g. Monthly Assessment">
                  </label>
                </div>

                <div class="marks-summary">
                  <div>
                    <span>Total questions</span>
                    <strong id="totalQuestions">11</strong>
                  </div>
                  <div>
                    <span>Total marks</span>
                    <strong id="totalMarks">20</strong>
                  </div>
                </div>

                <p class="hint">
                  Very Short: 1 mark each · Short: 2 marks each · Long: 4 marks each.
                  Questions are selected from your uploaded PDFs. No questions are invented.
                </p>

                <button id="generateBtn" class="primary" type="submit">
                  Generate examination paper
                </button>
              </form>

              <div id="generateMessage" class="message" role="status"></div>
            </div>

            <div id="paperPreview" class="panel hidden"></div>
          </section>

          <section id="historyView" class="exam-view hidden">
            <div class="panel">
              <div class="panel-heading">
                <div>
                  <h3>Examination history</h3>
                  <p class="muted">Open, print or download previously generated papers.</p>
                </div>
                <button id="refreshPapers" class="secondary">Refresh</button>
              </div>
              <div id="papersList" class="empty-state">Loading papers...</div>
            </div>
          </section>

        </div>
      `;

      bind();
      initialize();
    }
  };

})();