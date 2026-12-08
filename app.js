/* StudentDesk Exam Portal - uses the StudentDesk Supabase project configured in ../config.js. */
(() => {
  const cfg = window.EXAM_APP_CONFIG || {};
  const $ = id => document.getElementById(id);
  const supabaseLib = window.supabase;
  let db, currentUser, docsCache = [], papersCache = [], currentPaper = null;

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const showMessage = (id, message, type="") => { const el=$(id); if(el){el.textContent=message;el.className="message "+type;} };
  const toast = message => { const el=$("toast");el.textContent=message;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2600); };
  const requireConfig = () => {
    if (!supabaseLib?.createClient) throw new Error("Supabase library did not load. Refresh the page.");
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_ANON_KEY.includes("PASTE_")) throw new Error("Add your existing Supabase anon/publishable key in config.js.");
    if (!cfg.AI_WORKER_URL || cfg.AI_WORKER_URL.includes("PASTE_")) throw new Error("Add your deployed AI Worker URL in config.js before generating questions.");
    db = supabaseLib.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
  };
  const setView = name => {
    document.querySelectorAll(".view").forEach(v=>v.classList.add("hidden"));
    $(name+"View")?.classList.remove("hidden");
    document.querySelectorAll(".nav-link").forEach(b=>b.classList.toggle("active",b.dataset.view===name));
    const titles={dashboard:"Overview",materials:"Upload PDF",generate:"Generate exam",history:"Exam history"};
    $("pageTitle").textContent=titles[name]||"Overview";
    if(name==="materials") loadDocuments();
    if(name==="history") loadPapers();
    if(name==="dashboard") loadRecent();
    if(name==="generate") loadGeneratorOptions();
  };
  const ensureSignedIn = async () => {
    const {data:{session},error}=await db.auth.getSession();
    if(error) throw error;
    if(session?.user){currentUser=session.user;showApp();}
    else { $("loginView").classList.remove("hidden");$("appView").classList.add("hidden"); }
  };
  const showApp = () => {
    $("loginView").classList.add("hidden");$("appView").classList.remove("hidden");
    $("signedInEmail").textContent=currentUser?.email||"Signed in";
    setView("dashboard");
  };

  async function extractPdfText(file) {
    if(!window.pdfjsLib) throw new Error("PDF reader library did not load.");
    pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const buffer=await file.arrayBuffer();
    const pdf=await pdfjsLib.getDocument({data:buffer}).promise;
    let pages=[];
    for(let n=1;n<=pdf.numPages;n++){
      const page=await pdf.getPage(n);
      const content=await page.getTextContent();
      pages.push(content.items.map(x=>x.str).join(" "));
    }
    const text=pages.join("\n").replace(/[ \t]+/g," ").trim();
    if(text.length<80) throw new Error("Very little selectable text was found. This may be a scanned PDF; please upload a text-based PDF or OCR it first.");
    return {text,pageCount:pdf.numPages};
  }

  async function uploadPdf(event) {
    event.preventDefault();
    const file=$("pdfFile").files[0];
    if(!file) return;
    if(file.type!=="application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {showMessage("uploadProgress","Please choose a PDF file.","error");return;}
    if(file.size>25*1024*1024){showMessage("uploadProgress","PDF is larger than 25 MB. Please compress it first.","error");return;}
    const cls=Number($("uploadClass").value), subject=$("uploadSubject").value.trim(), chapter=$("uploadChapter").value.trim();
    const button=$("uploadForm").querySelector("button[type=submit]");
    button.disabled=true;button.textContent="Reading and uploading...";
    try{
      showMessage("uploadProgress","Extracting PDF text in your browser...");
      const {text,pageCount}=await extractPdfText(file);
      const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
      const path=`${currentUser.id}/class-${cls}/${Date.now()}-${safeName}`;
      const {error:storageError}=await db.storage.from("exam-source-pdfs").upload(path,file,{contentType:"application/pdf",upsert:false});
      if(storageError) throw storageError;
      const {data:doc,error:dbError}=await db.from("exam_documents").insert({
        owner_id:currentUser.id,class_level:cls,subject_name:subject,chapter_name:chapter,
        file_name:file.name,storage_path:path,page_count:pageCount,extracted_text:text
      }).select().single();
      if(dbError){await db.storage.from("exam-source-pdfs").remove([path]);throw dbError;}
      showMessage("uploadProgress",`Uploaded successfully. ${pageCount} pages saved to Class ${cls} → ${subject} → ${chapter}.`,"success");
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
    const cls=Number($("genClass").value),subject=$("genSubject").value,chapter=$("genChapter").value;
    const counts={very_short:Number($("veryShortCount").value)||0,short:Number($("shortCount").value)||0,long:Number($("longCount").value)||0};
    const total=counts.very_short+counts.short+counts.long;
    if(total<1){showMessage("generateMessage","Enter at least one question.","error");return;}
    if(total>60){showMessage("generateMessage","For reliability, generate no more than 60 questions per paper.","error");return;}
    let query=db.from("exam_documents").select("id,class_level,subject_name,chapter_name,extracted_text").eq("class_level",cls);
    if(subject)query=query.eq("subject_name",subject);
    if(chapter)query=query.eq("chapter_name",chapter);
    const {data:docs,error}=await query;
    if(error){showMessage("generateMessage",error.message,"error");return;}
    if(!docs?.length){showMessage("generateMessage","No source PDFs found for this selection. Upload a PDF first.","error");return;}
    const sourceText=docs.map(d=>`SUBJECT: ${d.subject_name}\nCHAPTER: ${d.chapter_name}\n${d.extracted_text}`).join("\n\n--- SOURCE DOCUMENT ---\n\n");
    if(sourceText.length>180000){showMessage("generateMessage","The selected source material is very large. Please select fewer chapters or split the PDF into smaller chapter files.","error");return;}
    const button=$("generateBtn");button.disabled=true;button.textContent="Generating questions...";
    showMessage("generateMessage","The AI is reading the selected source material and preparing the paper. Please wait.");
    try{
      const response=await fetch(cfg.AI_WORKER_URL.replace(/\/$/,"")+"/generate",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({class_level:cls,subject:subject||"All subjects",chapter:chapter||"All selected chapters",difficulty:$("difficulty").value,counts,source_text:sourceText})
      });
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.error||`AI service returned ${response.status}`);
      const questions=validateQuestions(payload.questions,counts);
      const title=$("paperTitle").value.trim()||`Class ${cls} Examination`;
      const totalMarks=counts.very_short+2*counts.short+4*counts.long;
      const {data:paper,error:paperErr}=await db.from("exam_papers").insert({
        owner_id:currentUser.id,class_level:cls,subject_name:subject||"All subjects",
        chapter_name:chapter||"All selected chapters",title,difficulty:$("difficulty").value,
        very_short_count:counts.very_short,short_count:counts.short,long_count:counts.long,
        total_marks:totalMarks,total_questions:questions.length
      }).select().single();
      if(paperErr)throw paperErr;
      const rows=questions.map((q,i)=>({owner_id:currentUser.id,paper_id:paper.id,question_text:q.question,question_type:q.type,marks:q.marks,answer_text:q.answer||null,display_order:i+1,source_chapter:q.chapter||chapter||null}));
      const {error:qErr}=await db.from("exam_paper_questions").insert(rows);
      if(qErr){await db.from("exam_papers").delete().eq("id",paper.id);throw qErr;}
      currentPaper={...paper,questions};
      renderPaper(currentPaper);
      showMessage("generateMessage","Question paper generated and saved successfully.","success");
      toast("Examination paper saved.");
    }catch(err){showMessage("generateMessage",err.message||"Question generation failed.","error");}
    finally{button.disabled=false;button.textContent="Generate examination paper";}
  }
  function validateQuestions(input,counts){
    if(!Array.isArray(input))throw new Error("AI response did not contain a valid questions list.");
    const expected={very_short:counts.very_short,short:counts.short,long:counts.long};
    const cleaned=input.map(q=>{
      const type=String(q.type||"").toLowerCase().replace(/[\s-]/g,"_");
      if(!["very_short","short","long"].includes(type))return null;
      const marks={very_short:1,short:2,long:4}[type];
      return {type,marks,question:String(q.question||"").trim(),answer:String(q.answer||"").trim(),chapter:String(q.chapter||"").trim()};
    }).filter(q=>q&&q.question);
    const result=[];
    for(const type of ["very_short","short","long"]){
      const group=cleaned.filter(q=>q.type===type);
      if(group.length<expected[type])throw new Error(`AI returned ${group.length} ${type} questions; ${expected[type]} required. Try again.`);
      result.push(...group.slice(0,expected[type]));
    }
    return result;
  }

  function renderPaper(paper){
    const questions=paper.questions||[];
    const sections=[["very_short","Section A: Very Short Answer Questions"],["short","Section B: Short Answer Questions"],["long","Section C: Long Answer Questions"]];
    let number=0;
    const sectionHtml=sections.map(([type,title])=>{
      const qs=questions.filter(q=>q.type===type);
      if(!qs.length)return "";
      const marks=qs[0].marks;
      return `<div class="paper-section"><h3>${title} (${qs.length} × ${marks} = ${qs.length*marks} marks)</h3>${qs.map(q=>{number++;return `<div class="question"><span class="qnum">${number}.</span><span>${escapeHtml(q.question)}</span><span class="marks">[${q.marks}]</span></div>`;}).join("")}</div>`;
    }).join("");
    const box=$("paperPreview");box.classList.remove("hidden");
    box.innerHTML=`<div class="panel-heading"><div><h3>Generated paper</h3><p class="muted">Saved in your examination history.</p></div><div class="row-actions"><button id="toggleAnswers" class="secondary">Show answer key</button><button id="downloadPaper" class="secondary">Download Word</button><button id="printPaper" class="primary">Print / PDF</button></div></div><div id="paperPrintable"><div class="paper-head"><h2>${escapeHtml(paper.title)}</h2><p>Class ${paper.class_level} · ${escapeHtml(paper.subject_name)} · ${escapeHtml(paper.chapter_name)}</p><p>Time: __________ &nbsp;&nbsp; Full Marks: ${paper.total_marks}</p></div><p><b>Instructions:</b> Answer all questions. Marks are indicated alongside each question.</p>${sectionHtml}<h3 style="text-align:right">Total: ${paper.total_marks} Marks</h3></div><div id="answerKey" class="hidden"><hr><h2>Teacher Answer Key</h2>${questions.map((q,i)=>`<p><b>${i+1}.</b> ${escapeHtml(q.answer||"Answer not provided.")}</p>`).join("")}</div>`;
    $("printPaper").addEventListener("click",()=>window.print());
    $("toggleAnswers").addEventListener("click",()=>{const key=$("answerKey");key.classList.toggle("hidden");$("toggleAnswers").textContent=key.classList.contains("hidden")?"Show answer key":"Hide answer key";});
    $("downloadPaper").addEventListener("click",()=>downloadWord(paper));
    box.scrollIntoView({behavior:"smooth",block:"start"});
  }
  function downloadWord(paper){
    const questions=paper.questions||[];
    const groups=[["very_short","Section A: Very Short Answer Questions"],["short","Section B: Short Answer Questions"],["long","Section C: Long Answer Questions"]];
    let n=0,html=`<html><head><meta charset="utf-8"></head><body><h1 style="text-align:center">${escapeHtml(paper.title)}</h1><p>Class ${paper.class_level} | ${escapeHtml(paper.subject_name)} | ${escapeHtml(paper.chapter_name)}</p><p>Time: __________ | Full Marks: ${paper.total_marks}</p><p>Instructions: Answer all questions. Marks are indicated alongside each question.</p>`;
    for(const [type,title] of groups){const qs=questions.filter(q=>q.type===type);if(!qs.length)continue;html+=`<h3>${title}</h3><ol start="${n+1}">`;for(const q of qs){n++;html+=`<li>${escapeHtml(q.question)} <b>[${q.marks}]</b></li>`;}html+="</ol>";}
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
    currentPaper={...paper,questions:(qs||[]).map(q=>({type:q.question_type,marks:q.marks,question:q.question_text,answer:q.answer_text,chapter:q.source_chapter}))};
    setView("generate");renderPaper(currentPaper);
  }
  async function loadRecent(){await loadPapers("recentPapers");}
  function bind(){
    $("loginForm").addEventListener("submit",async e=>{e.preventDefault();showMessage("loginMessage","Signing in...");try{const {data,error}=await db.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error)throw error;currentUser=data.user;showApp();}catch(err){showMessage("loginMessage",err.message,"error");}});
    $("logoutBtn").addEventListener("click",async()=>{await db.auth.signOut();currentUser=null;$("appView").classList.add("hidden");$("loginView").classList.remove("hidden");});
    document.querySelectorAll(".nav-link").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.view)));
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
  document.addEventListener("DOMContentLoaded",async()=>{
    try{requireConfig();bind();await ensureSignedIn();}
    catch(err){$("loginView").classList.remove("hidden");showMessage("loginMessage",err.message,"error");}
  });
})();
