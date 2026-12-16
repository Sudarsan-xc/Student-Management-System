/* StudentDesk Exam Portal - uses the StudentDesk Supabase project configured in ../config.js. */
(() => {
  const cfg = window.STUDENTDESK_CONFIG || {};
  const $ = id => document.getElementById(id);
  const supabaseLib = window.supabase;
  let db, currentUser, docsCache = [], papersCache = [], currentPaper = null;
  const pageImageCache = new Map();

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const showMessage = (id, message, type="") => { const el=$(id); if(el){el.textContent=message;el.className="message "+type;} };
  const toast = message => { const el=$("toast");el.textContent=message;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600); };
  const requireConfig = () => {
    if (!supabaseLib?.createClient) throw new Error("Supabase library did not load. Refresh the page.");
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes("PASTE_")) throw new Error("Add your existing Supabase anon/publishable key in config.js.");
    db = supabaseLib.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
  };
  const setView = name => {
    document.querySelectorAll(".exam-view").forEach(v=>v.classList.add("hidden"));
    $(name+"View")?.classList.remove("hidden");
    document.querySelectorAll("[data-exam-view]").forEach(b=>b.classList.toggle("active",b.dataset.examView===name));
    const titles={dashboard:"Overview",materials:"Upload PDF",generate:"Generate exam",history:"Exam history"};
    $("pageTitle").textContent=titles[name]||"Overview";
    if(name==="materials") loadDocuments();
    if(name==="history") loadPapers();
    if(name==="dashboard") loadRecent();
    if(name==="generate") loadGeneratorOptions();
  };

  async function extractPdfText(file, onProgress = () => {}, ocrEveryPage = false) {
    if (!window.pdfjsLib) throw new Error("PDF reader library did not load.");
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const buffer = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
    const pages = new Array(pdf.numPages);
    const needsOcr = [];

    // First use normal PDF text extraction. OCR is reserved for pages that have
    // almost no selectable text, so text-based PDFs stay fast and lightweight.
    for (let n = 1; n <= pdf.numPages; n++) {
      onProgress(`Reading PDF text: page ${n} of ${pdf.numPages}...`);
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const pageText = content.items.map(item => item.str).join(" ").replace(/\s+/g, " ").trim();
      pages[n - 1] = pageText;
      const wordCount = pageText ? pageText.split(/\s+/).filter(Boolean).length : 0;
      // OCR sparse pages automatically. The optional full-page mode also handles
      // pages that mix selectable text with scanned/image-based question blocks.
      if (ocrEveryPage || pageText.length < 100 || wordCount < 16) needsOcr.push(n);
      page.cleanup?.();
    }

    let ocrUsed = false;
    if (needsOcr.length) {
      if (!window.Tesseract?.createWorker) {
        throw new Error("This PDF contains scanned/image pages. The OCR engine could not load. Check your internet connection, reload StudentDesk, and upload the PDF again.");
      }
      onProgress(`Scanned pages detected (${needsOcr.length}). Starting English OCR...`);
      let worker;
      try {
        worker = await window.Tesseract.createWorker("eng", 1, {
          logger: message => {
            if (message.status === "recognizing text") {
              const pct = Math.round((message.progress || 0) * 100);
              onProgress(`OCR is recognizing a scanned page... ${pct}%`);
            }
          }
        });
        for (let i = 0; i < needsOcr.length; i++) {
          const pageNumber = needsOcr[i];
          onProgress(`OCR scanned page ${i + 1} of ${needsOcr.length} (PDF page ${pageNumber})...`);
          const page = await pdf.getPage(pageNumber);
          const baseViewport = page.getViewport({ scale: 1 });
          const scale = Math.min(2, 1800 / Math.max(baseViewport.width, baseViewport.height));
          const viewport = page.getViewport({ scale: Math.max(1.35, scale) });
          const canvas = document.createElement("canvas");
          const context = canvas.getContext("2d", { willReadFrequently: true });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({ canvasContext: context, viewport }).promise;
          const result = await worker.recognize(canvas);
          const ocrText = String(result?.data?.text || "").replace(/\r/g, "\n").trim();
          const existingText = pages[pageNumber - 1] || "";
          if (ocrEveryPage && existingText) {
            // Keep the clean PDF text and append OCR lines only when they add
            // content not already present, reducing duplicate questions.
            const normalizedExisting = existingText.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
            const additions = ocrText.split(/\n+/).map(line => line.trim()).filter(line => {
              const normalizedLine = line.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
              return normalizedLine.length > 3 && !normalizedExisting.includes(normalizedLine);
            });
            pages[pageNumber - 1] = [existingText, ...additions].join("\n").trim();
          } else {
            pages[pageNumber - 1] = ocrText.replace(/\s+/g, " ").trim() || existingText;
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

    const text = pages.map((pageText, index) => `[Page ${index + 1}]\n${pageText || ""}`).join("\n").trim();
    if (text.replace(/\[Page \d+\]/g, "").trim().length < 80) {
      throw new Error("Not enough readable text was found, even after OCR. Check that the scanned pages are clear and upright. This OCR setup currently recognizes English text; handwritten or other-language pages may need clearer/source text.");
    }
    return { text, pageCount: pdf.numPages, ocrUsed, ocrPageCount: needsOcr.length };
  }

  async function uploadPdf(event) {
    event.preventDefault();
    if(!db || !currentUser){showMessage("uploadProgress","Your StudentDesk session is not ready. Please return to Dashboard and open Exam Portal again, or sign in again.","error");return;}
    const file=$("pdfFile").files[0];
    if(!file) return;
    if(file.type!=="application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {showMessage("uploadProgress","Please choose a PDF file.","error");return;}
    if(file.size>25*1024*1024){showMessage("uploadProgress","PDF is larger than 25 MB. Please compress it first.","error");return;}
    const cls=Number($("uploadClass").value), subject=$("uploadSubject").value.trim(), chapter=$("uploadChapter").value.trim();
    const ocrEveryPage = Boolean($("ocrEveryPage")?.checked);
    const button=$("uploadForm").querySelector("button[type=submit]");
    button.disabled=true;button.textContent="Reading and uploading...";
    try{
      showMessage("uploadProgress", ocrEveryPage ? "Reading selectable text and running OCR on every page to catch image-based questions in mixed PDFs..." : "Reading selectable PDF text. Fully scanned or text-sparse pages are detected and processed with OCR automatically...");
      const {text,pageCount,ocrUsed,ocrPageCount}=await extractPdfText(file, message => showMessage("uploadProgress", message), ocrEveryPage);
      const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
      const path=`${currentUser.id}/class-${cls}/${Date.now()}-${safeName}`;
      const {error:storageError}=await db.storage.from("exam-source-pdfs").upload(path,file,{contentType:"application/pdf",upsert:false});
      if(storageError) throw storageError;
      const {data:doc,error:dbError}=await db.from("exam_documents").insert({
        owner_id:currentUser.id,class_level:cls,subject_name:subject,chapter_name:chapter,
        file_name:file.name,storage_path:path,page_count:pageCount,extracted_text:text
      }).select().single();
      if(dbError){await db.storage.from("exam-source-pdfs").remove([path]);throw dbError;}
      const ocrNote = ocrUsed ? ` OCR processed ${ocrPageCount} page(s).` : " Selectable PDF text was extracted; no OCR was needed.";
      showMessage("uploadProgress",`Uploaded successfully. ${pageCount} pages saved to Class ${cls} → ${subject} → ${chapter}.${ocrNote} Please review extracted questions before generating a paper.`,"success");
      $("uploadForm").reset();await loadDocuments();await loadGeneratorOptions();toast("PDF added to your question bank.");
    }catch(err){showMessage("uploadProgress",err.message||"Upload failed.","error");}
    finally{button.disabled=false;button.textContent="Upload and save PDF";}
  }

  async function loadDocuments(){
    const box=$("documentsList");box.textContent="Loading materials...";
    const {data,error}=await db.from("exam_documents").select("id,class_level,subject_name,chapter_name,file_name,page_count,created_at").order("created_at",{ascending:false});
    if(error){box.textContent=error.message;return;}
    docsCache=data||[];
    if(!docsCache.length){box.innerHTML='<div class="empty-state">No PDFs uploaded yet. Upload your first class question collection above.</div>';return;}
    box.innerHTML=docsCache.map(d=>`<div class="doc-row"><div><div class="row-title">Class ${d.class_level} · ${escapeHtml(d.subject_name)} · ${escapeHtml(d.chapter_name)}</div><div class="row-sub">${escapeHtml(d.file_name)} · ${d.page_count||"?"} pages · ${new Date(d.created_at).toLocaleDateString()}</div></div><div class="row-actions"><button class="mini-btn" data-delete-doc="${d.id}">Delete</button></div></div>`).join("");
    box.querySelectorAll("[data-delete-doc]").forEach(b=>b.addEventListener("click",()=>deleteDocument(b.dataset.deleteDoc)));
  }
  async function deleteDocument(id){
    if(!confirm("Delete this PDF and its extracted source text?"))return;
    const {data:doc,error:readErr}=await db.from("exam_documents").select("storage_path").eq("id",id).single();
    if(readErr){toast(readErr.message);return;}
    const {error}=await db.from("exam_documents").delete().eq("id",id);
    if(error){toast(error.message);return;}
    if(doc?.storage_path) await db.storage.from("exam-source-pdfs").remove([doc.storage_path]);
    toast("PDF deleted.");loadDocuments();loadGeneratorOptions();
  }

  async function loadGeneratorOptions(){
    const cls=Number($("genClass").value);
    const {data,error}=await db.from("exam_documents").select("class_level,subject_name,chapter_name").eq("class_level",cls);
    if(error)return;
    docsCache=(docsCache.filter(d=>d.class_level!==cls)).concat(data||[]);
    const subjects=[...new Set((data||[]).map(x=>x.subject_name))].sort();
    const subject=$("genSubject").value;
    $("genSubject").innerHTML='<option value="">All subjects</option>'+subjects.map(s=>`<option>${escapeHtml(s)}</option>`).join("");
    if(subjects.includes(subject))$("genSubject").value=subject;
    updateChapterOptions();
  }
  function updateChapterOptions(){
    const cls=Number($("genClass").value),subject=$("genSubject").value;
    const rows=docsCache.filter(d=>d.class_level===cls&&(!subject||d.subject_name===subject));
    $("genChapter").innerHTML='<option value="">All uploaded chapters</option>'+[...new Set(rows.map(d=>d.chapter_name))].sort().map(c=>`<option>${escapeHtml(c)}</option>`).join("");
  }
  function updateMarks(){
    const v=Number($("veryShortCount").value)||0,s=Number($("shortCount").value)||0,l=Number($("longCount").value)||0;
    $("totalQuestions").textContent=v+s+l;$("totalMarks").textContent=v+2*s+4*l;
  }

  async function generateExam(event){
    event.preventDefault();
    if(!db || !currentUser){showMessage("generateMessage","Your StudentDesk session is not ready. Please sign in again.","error");return;}
    const cls=Number($("genClass").value),subject=$("genSubject").value,chapter=$("genChapter").value;
    const counts={very_short:Number($("veryShortCount").value)||0,short:Number($("shortCount").value)||0,long:Number($("longCount").value)||0};
    const total=counts.very_short+counts.short+counts.long;
    if(total<1){showMessage("generateMessage","Enter at least one question.","error");return;}
    if(total>60){showMessage("generateMessage","For reliability, generate no more than 60 questions per paper.","error");return;}
    let query=db.from("exam_documents").select("id,class_level,subject_name,chapter_name,extracted_text,storage_path").eq("class_level",cls);
    if(subject)query=query.eq("subject_name",subject);
    if(chapter)query=query.eq("chapter_name",chapter);
    const {data:docs,error}=await query;
    if(error){showMessage("generateMessage",error.message,"error");return;}
    if(!docs?.length){showMessage("generateMessage","No source PDFs found for this selection. Upload a PDF first.","error");return;}
    const candidates=[];
    for(const doc of docs){
      for(const candidate of extractQuestionCandidates(doc.extracted_text||"")){
        const clean=candidate.text.replace(/\s+/g," ").trim();
        if(clean.length<8) continue;
        const normalized=clean.toLocaleLowerCase();
        if(candidates.some(x=>x.normalized===normalized)) continue;
        const marksMatch=clean.match(/(?:\[|\(|\b)(1|2|4)\s*(?:marks?|m)\s*(?:\]|\))?\s*$/i);
        let type, marks;
        if(marksMatch){marks=Number(marksMatch[1]);type=marks===1?"very_short":marks===2?"short":"long";}
        else {
          const words=clean.split(/\s+/).length;
          type=words<=16?"very_short":words<=38?"short":"long";
          marks=type==="very_short"?1:type==="short"?2:4;
        }
        candidates.push({type,marks,question:clean.replace(/\s*(?:\[|\()\s*[124]\s*(?:marks?|m)\s*(?:\]|\))\s*$/i,""),answer:"",chapter:doc.chapter_name,normalized,sourcePage:candidate.page,sourceDocument:doc});
      }
    }
    const expected={very_short:counts.very_short,short:counts.short,long:counts.long};
    const picked=[];
    for(const type of ["very_short","short","long"]){
      const pool=candidates.filter(q=>q.type===type);
      if(pool.length<expected[type]){
        showMessage("generateMessage",`The PDFs contain only ${pool.length} usable ${type.replace("_"," ")} questions; ${expected[type]} requested. Upload a question bank with more questions or reduce that count. No questions will be invented.` ,"error");
        return;
      }
      picked.push(...shuffle(pool).slice(0,expected[type]));
    }
    if(!picked.length){showMessage("generateMessage","No numbered questions could be extracted. Check that the PDF contains selectable text and numbered questions.","error");return;}
    const button=$("generateBtn");button.disabled=true;button.textContent="Preparing paper...";
    showMessage("generateMessage","Selecting questions directly from your uploaded PDFs. No AI or external worker is used.");
    try{
      const title=$("paperTitle").value.trim()||`Class ${cls} Examination`;
      const totalMarks=counts.very_short+2*counts.short+4*counts.long;
      const {data:paper,error:paperErr}=await db.from("exam_papers").insert({
        owner_id:currentUser.id,class_level:cls,subject_name:subject||"All subjects",
        chapter_name:chapter||"All selected chapters",title,difficulty:$("difficulty").value,
        very_short_count:counts.very_short,short_count:counts.short,long_count:counts.long,
        total_marks:totalMarks,total_questions:picked.length
      }).select().single();
      if(paperErr)throw paperErr;
      showMessage("generateMessage","Capturing original PDF diagrams and question images. This may take a little longer...");
      const rows=[];
      for(let i=0;i<picked.length;i++){
        const q=picked[i];
        let questionImage=null;
        if(q.sourcePage && q.sourceDocument?.storage_path){
          try{ questionImage=await getSourcePageImage(q.sourceDocument,q.sourcePage); }
          catch(imageErr){ console.warn("Could not capture source page image",imageErr); }
        }
        q.question_image=questionImage;
        rows.push({owner_id:currentUser.id,paper_id:paper.id,question_text:q.question,question_type:q.type,marks:q.marks,answer_text:null,display_order:i+1,source_chapter:q.chapter||chapter||null,question_image:questionImage});
      }
      const {error:qErr}=await db.from("exam_paper_questions").insert(rows);
      if(qErr){await db.from("exam_papers").delete().eq("id",paper.id);throw qErr;}
      currentPaper={...paper,questions:picked};
      renderPaper(currentPaper);
      showMessage("generateMessage","Paper generated from the uploaded PDF questions and saved successfully.","success");
      toast("Examination paper saved.");
    }catch(err){showMessage("generateMessage",err.message||"Paper generation failed.","error");}
    finally{button.disabled=false;button.textContent="Generate examination paper";}
  }
  function extractQuestionCandidates(text){
    const source=String(text||"");
    const pageBlocks=[...source.matchAll(/\[Page\s+(\d+)\]([\s\S]*?)(?=\[Page\s+\d+\]|$)/gi)];
    const blocks=pageBlocks.length?pageBlocks.map(m=>({page:Number(m[1]),text:m[2]})):[{page:null,text:source}];
    const out=[];
    for(const block of blocks){
      const normalized=String(block.text||"").replace(/\u00a0/g," ").replace(/[\r\t]+/g," ").replace(/\n+/g," ").replace(/\s{2,}/g," ").trim();
      if(!normalized)continue;
      const pattern=/(?:^|\s)(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[.)、:-]\s+/gi;
      const hits=[];let m;
      while((m=pattern.exec(normalized))!==null) hits.push({start:m.index+(m[0].length-m[0].trimStart().length),bodyStart:pattern.lastIndex});
      for(let i=0;i<hits.length;i++){
        const h=hits[i],end=i+1<hits.length?hits[i+1].start:normalized.length;
        let body=normalized.slice(h.bodyStart,end).trim();
        body=body.replace(/\s+(?:[A-Da-d][.)]|\([A-Da-d]\))\s+[^?]{1,100}(?=\s+(?:[A-Da-d][.)]|\([A-Da-d]\))|$)/g," ").trim();
        if(body.length>=8)out.push({text:body,page:block.page});
      }
    }
    return out;
  }

  async function getSourcePageImage(docRecord,pageNumber){
    const cacheKey=`${docRecord.id}:${pageNumber}`;
    if(pageImageCache.has(cacheKey))return pageImageCache.get(cacheKey);
    const {data:blob,error}=await db.storage.from("exam-source-pdfs").download(docRecord.storage_path);
    if(error)throw error;
    const pdf=await window.pdfjsLib.getDocument({data:await blob.arrayBuffer()}).promise;
    const page=await pdf.getPage(pageNumber);
    const base=page.getViewport({scale:1});
    const scale=Math.min(1.35,1100/Math.max(base.width,base.height));
    const viewport=page.getViewport({scale:Math.max(.8,scale)});
    const canvas=document.createElement("canvas");
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    const ctx=canvas.getContext("2d");
    await page.render({canvasContext:ctx,viewport}).promise;
    const dataUrl=canvas.toDataURL("image/jpeg",.68);
    canvas.width=0;canvas.height=0;page.cleanup?.();
    pageImageCache.set(cacheKey,dataUrl);
    return dataUrl;
  }

  function shuffle(items){
    const copy=items.slice();
    for(let i=copy.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[copy[i],copy[j]]=[copy[j],copy[i]];}
    return copy;
  }

  function renderPaper(paper){
    const questions=paper.questions||[];
    const sections=[["very_short","Section A: Very Short Answer Questions"],["short","Section B: Short Answer Questions"],["long","Section C: Long Answer Questions"]];
    let number=0;
    const sectionHtml=sections.map(([type,title])=>{
      const qs=questions.filter(q=>q.type===type);
      if(!qs.length)return "";
      const marks=qs[0].marks;
      return `<div class="paper-section"><h3>${title} (${qs.length} × ${marks} = ${qs.length*marks} marks)</h3>${qs.map(q=>{number++;return `<div class="question"><span class="qnum">${number}.</span><span>${escapeHtml(q.question)}${q.question_image?`<div class="question-figure"><img src="${q.question_image}" alt="Original figure from source PDF" style="display:block;max-width:100%;max-height:420px;object-fit:contain;margin:10px 0;border:1px solid #ddd"></div>`:""}</span><span class="marks">[${q.marks}]</span></div>`;}).join("")}</div>`;
    }).join("");
    const box=$("paperPreview");box.classList.remove("hidden");
    box.innerHTML=`<div class="panel-heading"><div><h3>Generated paper</h3><p class="muted">Saved in your examination history.</p></div><div class="row-actions"><button id="toggleAnswers" class="secondary">Show answer key</button><button id="downloadPaper" class="secondary">Download Word</button><button id="printPaper" class="primary">Print / PDF</button></div></div><div id="paperPrintable"><div class="paper-head"><h2>${escapeHtml(paper.title)}</h2><p>Class ${paper.class_level} · ${escapeHtml(paper.subject_name)} · ${escapeHtml(paper.chapter_name)}</p><p>Time: __________ &nbsp;&nbsp; Full Marks: ${paper.total_marks}</p></div><p><b>Instructions:</b> Answer all questions. Marks are indicated alongside each question.</p>${sectionHtml}<h3 style="text-align:right">Total: ${paper.total_marks} Marks</h3></div><div id="answerKey" class="hidden"><hr><h2>Teacher Answer Key (answers only when included in the source PDF)</h2>${questions.map((q,i)=>`<p><b>${i+1}.</b> ${escapeHtml(q.answer||"No answer was extracted from the source PDF.")}</p>`).join("")}</div>`;
    $("printPaper").addEventListener("click",()=>window.print());
    $("toggleAnswers").addEventListener("click",()=>{const key=$("answerKey");key.classList.toggle("hidden");$("toggleAnswers").textContent=key.classList.contains("hidden")?"Show answer key":"Hide answer key";});
    $("downloadPaper").addEventListener("click",()=>downloadWord(paper));
    box.scrollIntoView({behavior:"smooth",block:"start"});
  }
  function downloadWord(paper){
    const questions=paper.questions||[];
    const groups=[["very_short","Section A: Very Short Answer Questions"],["short","Section B: Short Answer Questions"],["long","Section C: Long Answer Questions"]];
    let n=0,html=`<html><head><meta charset="utf-8"></head><body><h1 style="text-align:center">${escapeHtml(paper.title)}</h1><p>Class ${paper.class_level} | ${escapeHtml(paper.subject_name)} | ${escapeHtml(paper.chapter_name)}</p><p>Time: __________ | Full Marks: ${paper.total_marks}</p><p>Instructions: Answer all questions. Marks are indicated alongside each question.</p>`;
    for(const [type,title] of groups){const qs=questions.filter(q=>q.type===type);if(!qs.length)continue;html+=`<h3>${title}</h3><ol start="${n+1}">`;for(const q of qs){n++;html+=`<li>${escapeHtml(q.question)}${q.question_image?`<br><img src="${q.question_image}" alt="Question figure" style="max-width:100%;max-height:420px">`:""} <b>[${q.marks}]</b></li>`;}html+="</ol>";}
    html+="</body></html>";
    const blob=new Blob(["\ufeff",html],{type:"application/msword"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=`Class-${paper.class_level}-Question-Paper.doc`;a.click();URL.revokeObjectURL(url);
  }

  async function loadPapers(target="papersList"){
    const box=$(target);if(!box)return;box.textContent="Loading papers...";
    const {data,error}=await db.from("exam_papers").select("*").order("created_at",{ascending:false}).limit(100);
    if(error){box.textContent=error.message;return;}
    papersCache=data||[];
    if(!papersCache.length){box.innerHTML='<div class="empty-state">No examination papers generated yet.</div>';return;}
    box.innerHTML=papersCache.map(p=>`<div class="paper-row"><div><div class="row-title">${escapeHtml(p.title)} · Class ${p.class_level}</div><div class="row-sub">${escapeHtml(p.subject_name)} · ${p.total_questions} questions · ${p.total_marks} marks · ${new Date(p.created_at).toLocaleString()}</div></div><div class="row-actions"><button class="mini-btn" data-open-paper="${p.id}">Open</button></div></div>`).join("");
    box.querySelectorAll("[data-open-paper]").forEach(b=>b.addEventListener("click",()=>openPaper(b.dataset.openPaper)));
  }
  async function openPaper(id){
    const {data:paper,error}=await db.from("exam_papers").select("*").eq("id",id).single();
    if(error){toast(error.message);return;}
    const {data:qs,error:qErr}=await db.from("exam_paper_questions").select("*").eq("paper_id",id).order("display_order");
    if(qErr){toast(qErr.message);return;}
    currentPaper={...paper,questions:(qs||[]).map(q=>({type:q.question_type,marks:q.marks,question:q.question_text,answer:q.answer_text,chapter:q.source_chapter,question_image:q.question_image||null}))};
    setView("generate");renderPaper(currentPaper);
  }
  async function loadRecent(){await loadPapers("recentPapers");}
  function bind(){
    document.querySelectorAll("[data-exam-view]").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.examView)));
    document.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.go)));
    document.querySelectorAll(".class-card").forEach(b=>b.addEventListener("click",()=>{$("genClass").value=b.dataset.class;setView("generate");}));
    $("uploadForm").addEventListener("submit",uploadPdf);
    $("refreshDocs").addEventListener("click",loadDocuments);
    $("genClass").addEventListener("change",loadGeneratorOptions);
    $("genSubject").addEventListener("change",updateChapterOptions);
    ["veryShortCount","shortCount","longCount"].forEach(id=>$(id).addEventListener("input",updateMarks));
    $("generateForm").addEventListener("submit",generateExam);
    $("refreshPapers").addEventListener("click",loadPapers);
  }
  async function initialize(){
    try{
      requireConfig();
      const {data:{session},error}=await db.auth.getSession();
      if(error) throw error;
      if(!session?.user) throw new Error("Your StudentDesk session was not found. Please sign in again.");
      currentUser=session.user;
      setView("dashboard");
    }catch(err){
      const host=$("embeddedExamPortal");
      if(host) host.insertAdjacentHTML("afterbegin",`<div class="panel message error">${escapeHtml(err.message||"Unable to open Exam Portal.")}</div>`);
    }
  }

  window.StudentDeskExam = { open: () => {
    const host=$("content");
    if(!host) return;
    host.innerHTML = "<div id=\"embeddedExamPortal\">\n<div class=\"exam-toolbar\">\n  <button class=\"secondary\" data-exam-view=\"dashboard\">Overview</button>\n  <button class=\"secondary\" data-exam-view=\"materials\">Upload PDF</button>\n  <button class=\"secondary\" data-exam-view=\"generate\">Generate exam</button>\n  <button class=\"secondary\" data-exam-view=\"history\">Exam history</button>\n</div>\n      <section id=\"dashboardView\" class=\"exam-view\">\n        <div class=\"welcome-card\">\n          <div><p class=\"eyebrow light\">YOUR EXAM WORKSPACE</p><h2>Prepare examinations in minutes.</h2><p>Upload your class-wise source PDFs once, then generate fresh papers whenever you need them.</p></div>\n          <div class=\"welcome-icon\">\u2726</div>\n        </div>\n        <div class=\"class-grid\">\n          <button class=\"class-card\" data-class=\"6\"><span>CLASS</span><strong>6</strong><small>Question bank</small></button>\n          <button class=\"class-card\" data-class=\"7\"><span>CLASS</span><strong>7</strong><small>Question bank</small></button>\n          <button class=\"class-card\" data-class=\"8\"><span>CLASS</span><strong>8</strong><small>Question bank</small></button>\n        </div>\n        <div class=\"panel\">\n          <div class=\"panel-heading\"><div><h3>Recent examination papers</h3><p class=\"muted\">Your latest generated papers</p></div><button class=\"text-button\" data-go=\"history\">View all</button></div>\n          <div id=\"recentPapers\" class=\"empty-state\">No examination papers generated yet.</div>\n        </div>\n      </section>\n\n      <section id=\"materialsView\" class=\"exam-view hidden\">\n        <div class=\"panel\">\n          <div class=\"panel-heading\"><div><h3>Upload source PDF</h3><p class=\"muted\">Upload the complete question collection for each class, subject and chapter.</p></div></div>\n          <form id=\"uploadForm\" class=\"form-grid\">\n            <label>Class<select id=\"uploadClass\" required><option value=\"6\">Class 6</option><option value=\"7\">Class 7</option><option value=\"8\">Class 8</option></select></label>\n            <label>Subject<input id=\"uploadSubject\" placeholder=\"e.g. Science\" required maxlength=\"80\"></label>\n            <label>Chapter<input id=\"uploadChapter\" placeholder=\"e.g. Chapter 1 - Our Environment\" required maxlength=\"120\"></label>\n            <label class=\"file-field\">PDF file<input id=\"pdfFile\" type=\"file\" accept=\"application/pdf,.pdf\" required><small>All classes (6, 7 and 8) accept normal text PDFs and scanned/image-only PDFs. Scanned pages are OCR-processed automatically. Original page diagrams and figures can be shown with selected questions.</small></label>\n            <label class=\"full-row\" style=\"display:flex;align-items:flex-start;gap:10px;font-weight:500\"><input id=\"ocrEveryPage\" type=\"checkbox\" style=\"width:auto;margin-top:4px\"><span>Run OCR on every page (use for mixed PDFs that contain selectable text plus question text embedded as images).<small style=\"display:block;font-weight:400\">Leave unchecked for normal text PDFs or fully scanned PDFs; those are handled automatically.</small></span></label>\n            <div class=\"full-row\"><button class=\"primary\" type=\"submit\">Upload and save PDF</button></div>\n          </form>\n          <div id=\"uploadProgress\" class=\"message\" role=\"status\"></div>\n        </div>\n        <div class=\"panel\">\n          <div class=\"panel-heading\"><div><h3>Uploaded materials</h3><p class=\"muted\">Saved PDFs are kept in your question bank.</p></div><button id=\"refreshDocs\" class=\"secondary\">Refresh</button></div>\n          <div id=\"documentsList\" class=\"empty-state\">Loading materials...</div>\n        </div>\n      </section>\n\n      <section id=\"generateView\" class=\"exam-view hidden\">\n        <div class=\"panel\">\n          <div class=\"panel-heading\"><div><h3>Build a question paper</h3><p class=\"muted\">Choose the class, scope and exact number of questions.</p></div></div>\n          <form id=\"generateForm\">\n            <div class=\"form-grid\">\n              <label>Class<select id=\"genClass\"><option value=\"6\">Class 6</option><option value=\"7\">Class 7</option><option value=\"8\">Class 8</option></select></label>\n              <label>Subject<select id=\"genSubject\"><option value=\"\">All subjects</option></select></label>\n              <label>Chapter scope<select id=\"genChapter\"><option value=\"\">All uploaded chapters</option></select></label>\n              <label>Difficulty<select id=\"difficulty\"><option value=\"Mixed\">Mixed</option><option value=\"Easy\">Easy</option><option value=\"Medium\">Medium</option><option value=\"Hard\">Hard</option></select></label>\n              <label>Very short answer (1 mark)<input id=\"veryShortCount\" type=\"number\" min=\"0\" max=\"100\" value=\"6\" required></label>\n              <label>Short answer (2 marks)<input id=\"shortCount\" type=\"number\" min=\"0\" max=\"100\" value=\"3\" required></label>\n              <label>Long answer (4 marks)<input id=\"longCount\" type=\"number\" min=\"0\" max=\"100\" value=\"2\" required></label>\n              <label>Paper title<input id=\"paperTitle\" maxlength=\"120\" placeholder=\"e.g. Monthly Assessment\"></label>\n            </div>\n            <div class=\"marks-summary\">\n              <div><span>Total questions</span><strong id=\"totalQuestions\">11</strong></div>\n              <div><span>Total marks</span><strong id=\"totalMarks\">20</strong></div>\n            </div>\n            <p class=\"hint\">Questions are selected from your uploaded PDFs. Original page figures are included where available. No new questions are written. Review extracted text and diagrams before printing.</p>\n            <button id=\"generateBtn\" class=\"primary\" type=\"submit\">Generate examination paper</button>\n          </form>\n          <div id=\"generateMessage\" class=\"message\" role=\"status\"></div>\n        </div>\n        <div id=\"paperPreview\" class=\"panel hidden\"></div>\n      </section>\n\n      <section id=\"historyView\" class=\"exam-view hidden\">\n        <div class=\"panel\">\n          <div class=\"panel-heading\"><div><h3>Examination history</h3><p class=\"muted\">Open, print or download previously generated papers.</p></div><button id=\"refreshPapers\" class=\"secondary\">Refresh</button></div>\n          <div id=\"papersList\" class=\"empty-state\">Loading papers...</div>\n        </div>\n      </section>\n</div>";
    bind();
    initialize();
  }};
})();
