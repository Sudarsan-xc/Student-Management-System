const cfg = window.STUDENTDESK_CONFIG || {};
let sb, currentUser, activeView = "dashboard", editing = null;
const $ = id => document.getElementById(id);
const modules = {
 students:{title:"Students",table:"students",fields:[
  ["student_no","Admission / Student ID","text",true],["full_name","Full name","text",true],["date_of_birth","Date of birth","date"],["gender","Gender","select",false,["Male","Female","Other"]],["grade","Grade","select",true,Array.from({length:12},(_,i)=>"Grade "+(i+1))],["section","Section","text"],["admission_date","Admission date","date"],["address","Address","textarea"],["status","Status","select",false,["Active","Transferred","Graduated","Inactive"]]],cols:["student_no","full_name","grade","section","status"]},
 guardians:{title:"Parents / Guardians",table:"guardians",fields:[["student_id","Student record ID","text",true],["name","Parent / guardian name","text",true],["relationship","Relationship","text"],["phone","Phone number","text"],["email","Email","email"],["address","Address","textarea"]],cols:["student_id","name","relationship","phone","email"]},
 attendance:{title:"Attendance",table:"attendance",fields:[["student_id","Student record ID","text",true],["attendance_date","Date","date",true],["status","Status","select",true,["Present","Absent","Late","Leave"]],["remarks","Remarks","textarea"]],cols:["student_id","attendance_date","status","remarks"]},
 exams:{title:"Examinations & Results",table:"exam_results",fields:[["student_id","Student record ID","text",true],["exam_name","Examination","text",true],["subject","Subject","text",true],["exam_date","Exam date","date"],["full_marks","Full marks","number"],["obtained_marks","Obtained marks","number",true],["grade","Grade / letter","text"],["remarks","Remarks","textarea"]],cols:["student_id","exam_name","subject","obtained_marks","full_marks","grade"]},
 fees:{title:"Fees & Payments",table:"fee_payments",fields:[["student_id","Student record ID","text",true],["fee_type","Fee type","text",true],["amount","Amount","number",true],["paid_amount","Paid amount","number"],["due_date","Due date","date"],["payment_date","Payment date","date"],["payment_method","Payment method","select",false,["Cash","Bank transfer","Mobile wallet","Other"]],["status","Status","select",false,["Paid","Partially paid","Pending","Waived"]],["receipt_no","Receipt number","text"]],cols:["student_id","fee_type","amount","paid_amount","status","payment_date"]},
 documents:{title:"Documents & Certificates",table:"student_documents",fields:[["student_id","Student record ID","text",true],["title","Document title","text",true],["document_type","Document type","select",false,["Birth certificate","Transfer certificate","Marksheet","Photo","Other"]],["file","Upload file","file",true],["notes","Notes","textarea"]],cols:["student_id","title","document_type","file_path","created_at"]}
};
function toast(msg){$("toast").textContent=msg;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),2600)}
function ready(){return cfg.SUPABASE_URL?.startsWith("https://") && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.startsWith("YOUR_")}
async function init(){
 if(!ready()){ $("loginError").textContent="Add your Supabase URL and anon/publishable key in config.js, then reload."; return; }
 sb=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
 const {data:{session}}=await sb.auth.getSession(); if(session) enter(session.user);
 sb.auth.onAuthStateChange((_e,s)=>s?enter(s.user):showLogin());
}
function showLogin(){$("loginScreen").classList.remove("hidden");$("appShell").classList.add("hidden")}
function enter(user){currentUser=user;$("loginScreen").classList.add("hidden");$("appShell").classList.remove("hidden");$("adminEmail").textContent=user.email;renderView("dashboard")}
$("loginForm").addEventListener("submit",async e=>{e.preventDefault();$("loginError").textContent="";const {error}=await sb.auth.signInWithPassword({email:$("email").value,password:$("password").value});if(error)$("loginError").textContent=error.message});
$("signOut").onclick=()=>sb.auth.signOut();
$("nav").addEventListener("click",e=>{const b=e.target.closest("[data-view]");if(!b)return;document.querySelectorAll(".nav-item").forEach(x=>x.classList.remove("active"));b.classList.add("active");renderView(b.dataset.view)});
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
async function count(table){const {count,error}=await sb.from(table).select("*",{count:"exact",head:true});return error?"—":count}
async function renderView(view){
 activeView=view;const names={dashboard:"Dashboard",reports:"Reports",...Object.fromEntries(Object.entries(modules).map(([k,v])=>[k,v.title]))};$("pageTitle").textContent=names[view]||"Dashboard";
 if(view==="dashboard"){const [s,a,e,f]=await Promise.all(["students","attendance","exam_results","fee_payments"].map(count));$("content").innerHTML=`<div class="welcome"><h3>Good day, Administrator</h3><p class="muted">Here is an overview of your student records.</p></div><div class="notice">For privacy, create your administrator account directly in Supabase Authentication. Public sign-ups should remain disabled. Add the database SQL from <b>supabase/schema.sql</b> before using the modules.</div><div class="stats">${[["Total students",s,"Registered student profiles"],["Attendance records",a,"Attendance entries"],["Exam records",e,"Marks and results"],["Fee records",f,"Payment entries"]].map(x=>`<div class="stat"><div class="label">${x[0]}</div><div class="value">${x[1]}</div><div class="hint">${x[2]}</div></div>`).join("")}</div><div class="panel"><div class="panel-head"><h3>Manage your school records</h3></div><div class="quick-grid">${Object.entries(modules).map(([k,m])=>`<button class="quick" data-quick="${k}"><b>${m.title}</b><span>Open and manage ${m.title.toLowerCase()}</span></button>`).join("")}</div></div>`;$("content").querySelectorAll("[data-quick]").forEach(b=>b.onclick=()=>{document.querySelector(`[data-view="${b.dataset.quick}"]`).click()});return}
 if(view==="reports"){await renderReports();return}
 if(!modules[view])return;await renderModule(view);
}
async function renderModule(key){
 const m=modules[key];$("content").innerHTML=`<div class="panel"><div class="panel-head"><div><h3>${m.title}</h3><p class="muted small-text">Create, search, update and remove records.</p></div><div class="toolbar"><input class="search" id="searchBox" placeholder="Search records..."><button class="primary" id="addRecord">+ Add record</button></div></div><div class="table-wrap"><table><thead><tr>${m.cols.map(c=>`<th>${c.replaceAll("_"," ")}</th>`).join("")}<th>Actions</th></tr></thead><tbody id="rows"><tr><td class="empty" colspan="${m.cols.length+1}">Loading records...</td></tr></tbody></table></div></div>`;
 $("addRecord").onclick=()=>openForm(key);$("searchBox").oninput=e=>loadRows(key,e.target.value);await loadRows(key);
}
async function loadRows(key,query=""){
 const m=modules[key];let req=sb.from(m.table).select("*").order("created_at",{ascending:false}).limit(500);
 const {data,error}=await req;if(error){$("rows").innerHTML=`<tr><td colspan="${m.cols.length+1}" class="empty">${esc(error.message)}<br>Check that supabase/schema.sql has been run.</td></tr>`;return}
 const filtered=(data||[]).filter(r=>!query||Object.values(r).some(v=>String(v??"").toLowerCase().includes(query.toLowerCase())));
 $("rows").innerHTML=filtered.length?filtered.map(r=>`<tr>${m.cols.map(c=>`<td>${esc(c==="file_path"?(r[c]||""):r[c])}</td>`).join("")}<td><div class="actions"><button class="table-btn" data-edit="${r.id}">Edit</button><button class="table-btn delete" data-del="${r.id}">Delete</button></div></td></tr>`).join(""):`<tr><td class="empty" colspan="${m.cols.length+1}">No records found. Add your first record.</td></tr>`;
 $("rows").querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>openForm(key,data.find(r=>String(r.id)===b.dataset.edit)));
 $("rows").querySelectorAll("[data-del]").forEach(b=>b.onclick=()=>removeRecord(key,b.dataset.del));
}
function openForm(key,row=null){
 const m=modules[key];editing=row?.id??null;$("dialogTitle").textContent=(row?"Edit ":"Add ")+m.title.toLowerCase();$("formFields").innerHTML="";
 m.fields.forEach(([name,label,type,required,opts])=>{const wrap=document.createElement("label");if(type==="textarea"){wrap.innerHTML=`${label}<textarea name="${name}" ${required?"required":""}>${esc(row?.[name]||"")}</textarea>`}
 else if(type==="select"){wrap.innerHTML=`${label}<select name="${name}" ${required?"required":""}><option value="">Select...</option>${opts.map(o=>`<option ${row?.[name]===o?"selected":""}>${esc(o)}</option>`).join("")}</select>`}
 else if(type==="file"){wrap.innerHTML=`${label}<input name="${name}" type="file" ${required&&!row?"required":""} accept=".pdf,.jpg,.jpeg,.png,.doc,.docx">`;wrap.className="wide";if(row?.file_path)wrap.innerHTML+=`<small class="muted">Current file: ${esc(row.file_path)}</small>`}
 else{wrap.innerHTML=`${label}<input name="${name}" type="${type}" value="${esc(row?.[name]||"")}" ${required&&!row?"required":""} ${type==="number"?'step="0.01"':""}>`}
 $("formFields").appendChild(wrap)});
 $("recordDialog").showModal();
}
async function removeRecord(key,id){if(!confirm("Delete this record? This cannot be undone."))return;const {error}=await sb.from(modules[key].table).delete().eq("id",id);if(error)toast(error.message);else{toast("Record deleted");loadRows(key)}}
$("closeDialog").onclick=$("cancelDialog").onclick=()=>$("recordDialog").close();
$("recordForm").addEventListener("submit",async e=>{e.preventDefault();const key=activeView,m=modules[key],fd=new FormData(e.target),record={};for(const f of m.fields){const [name,,type]=f;if(type==="file")continue;const val=fd.get(name);record[name]=val===""?null:val}
 if(key==="documents"){const file=fd.get("file");if(file&&file.size){const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");const path=`${currentUser.id}/${Date.now()}_${safe}`;const {error:upErr}=await sb.storage.from("student-documents").upload(path,file,{upsert:false});if(upErr){toast(upErr.message);return}record.file_path=path}}
 let result;if(editing){result=await sb.from(m.table).update(record).eq("id",editing)}else{result=await sb.from(m.table).insert(record)}if(result.error){toast(result.error.message);return}$("recordDialog").close();toast("Record saved successfully");renderModule(key)
});
async function renderReports(){
 const [students,attendance,exams,fees]=await Promise.all(["students","attendance","exam_results","fee_payments"].map(t=>sb.from(t).select("*").limit(1000)));
 if([students,attendance,exams,fees].some(x=>x.error)){$("content").innerHTML='<div class="panel">Unable to load reports. Check database setup and permissions.</div>';return}
 const byGrade={};(students.data||[]).forEach(s=>byGrade[s.grade]=(byGrade[s.grade]||0)+1);
 $("content").innerHTML=`<div class="panel"><div class="panel-head"><h3>Student distribution by grade</h3><button class="secondary" id="exportStudents">Export student CSV</button></div><div class="table-wrap"><table><thead><tr><th>Grade</th><th>Students</th></tr></thead><tbody>${Array.from({length:12},(_,i)=>`<tr><td>Grade ${i+1}</td><td>${byGrade["Grade "+(i+1)]||0}</td></tr>`).join("")}</tbody></table></div></div><div class="panel"><h3>Record totals</h3><p class="muted">Attendance: ${(attendance.data||[]).length} · Examination results: ${(exams.data||[]).length} · Fee entries: ${(fees.data||[]).length}</p></div>`;
 $("exportStudents").onclick=()=>{const rows=students.data||[];const cols=modules.students.cols;const csv=[cols.join(","),...rows.map(r=>cols.map(c=>'"'+String(r[c]??"").replaceAll('"','""')+'"').join(","))].join("\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download="students.csv";a.click();URL.revokeObjectURL(a.href)}
}
init();