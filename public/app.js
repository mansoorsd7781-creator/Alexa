const $ = s => document.querySelector(s);
let provider = localStorage.getItem("mai-provider") || "gemini";
let history = [];
let activeChatId = null;
let pendingAttachments = [];
let languageMode = localStorage.getItem("mai-language") || "auto";
const CHAT_STORE = "mai-chat-sessions";
function getChats(){try{return JSON.parse(localStorage.getItem(CHAT_STORE)||"[]")}catch{return[]}}
function putChats(chats){localStorage.setItem(CHAT_STORE,JSON.stringify(chats))}
function saveCurrentChat(){if(!history.length)return;const chats=getChats();let chat=chats.find(c=>c.id===activeChatId);if(!chat){chat={id:String(Date.now()),title:(history.find(m=>m.role==="user")?.content||"New chat").slice(0,42),updated:Date.now(),messages:[]};activeChatId=chat.id;chats.unshift(chat)}chat.messages=history.map(m=>({role:m.role,content:m.content,attachments:(m.attachments||[]).map(a=>({name:a.name,mimeType:a.mimeType}))}));chat.updated=Date.now();putChats(chats.slice(0,60));renderChatHistory()}
function renderChatHistory(){const list=$("#chatHistoryList");if(!list)return;const chats=getChats();list.innerHTML=chats.map(c=>`<div class="history-row"><button class="history-open" data-open-chat="${escapeHtml(c.id)}"><b>${escapeHtml(c.title||"Chat")}</b><small>${new Date(c.updated).toLocaleString()}</small></button><button class="history-delete" data-delete-chat="${escapeHtml(c.id)}" title="Delete chat">Delete</button></div>`).join("")||'<p class="muted">No saved chats yet. Start a conversation.</p>';list.querySelectorAll("[data-open-chat]").forEach(b=>b.onclick=()=>openChat(b.dataset.openChat));list.querySelectorAll("[data-delete-chat]").forEach(b=>b.onclick=()=>{putChats(getChats().filter(c=>c.id!==b.dataset.deleteChat));renderChatHistory()})}
function openChat(id){const chat=getChats().find(c=>c.id===id);if(!chat)return;activeChatId=id;history=chat.messages||[];messages.innerHTML="";$("#welcome").classList.toggle("hidden",history.length>0);history.forEach(m=>addMessage(m.role,m.content));showTab("chat")}
function showTab(tab){document.querySelectorAll(".nav").forEach(x=>x.classList.toggle("active",x.dataset.tab===tab));["chat","history","tasks","notes","memory"].forEach(t=>$("#"+t+"Panel").classList.toggle("hidden",t!==tab));$("#pageTitle").textContent=({chat:"AI Assistant",history:"Chat History",tasks:"Tasks",notes:"Notes",memory:"Alexa Memory"})[tab]||tab;if(tab==="memory")renderMemories()}
let voiceEnabled = localStorage.getItem("mai-voice") !== "off";
const messages = $("#messages");
function speakReply(text) {
  if (!voiceEnabled || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = languageMode === "telugu" ? "te-IN" : "en-IN";
  utterance.rate = 1;
  utterance.pitch = 1;
  const voices = window.speechSynthesis.getVoices();
  const preferred = voices.find(v => /en-IN/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
  if (preferred) utterance.voice = preferred;
  window.speechSynthesis.speak(utterance);
}
function updateVoiceButton() {
  const b = $("#voiceToggle");
  if (b) { b.textContent = voiceEnabled ? "🔊 Voice on" : "🔇 Voice off"; b.classList.toggle("voice-on", voiceEnabled); }
}
function escapeHtml(s){return s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function addMessage(role, content){
  $("#welcome").classList.add("hidden");
  const el=document.createElement("div");el.className=`message ${role}`;
  el.innerHTML=`<div class="who">${role==="user"?"YOU":"ALEXA"}</div>${escapeHtml(content)}`;
  messages.appendChild(el);messages.scrollTop=messages.scrollHeight;
}
async function refreshStatus(){
  try{const s=await (await fetch("/api/status")).json();const ready=provider==="gemini"?s.gemini:s.openai;
    $("#connectionLabel").textContent=ready?`${provider==="gemini"?"Gemini":"OpenAI"} connected`:"API key needed";
    $(".status-dot").style.background=ready?"#65d6a5":"#e0ad58";
  }catch{$("#connectionLabel").textContent="Server disconnected";}
}
$("#provider").value=provider;
document.querySelectorAll(".nav").forEach(btn=>btn.onclick=()=>{showTab(btn.dataset.tab);if(btn.dataset.tab==="history")renderChatHistory()});
$("#newChatBtn").onclick=()=>{history=[];activeChatId=null;messages.innerHTML="";$("#welcome").classList.remove("hidden");showTab("chat")};
$("#settingsOpen").onclick=()=>$("#settingsModal").classList.remove("hidden");
$("#settingsClose").onclick=()=>$("#settingsModal").classList.add("hidden");
$("#provider").onchange=e=>{provider=e.target.value;localStorage.setItem("mai-provider",provider);refreshStatus();};
$("#saveSettings").onclick=async()=>{
  const b=$("#saveSettings");b.disabled=true;b.textContent="Saving…";
  try{const r=await fetch("/api/settings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({geminiKey:$("#geminiKey").value,openaiKey:$("#openaiKey").value})});const d=await r.json();if(!r.ok)throw Error(d.error);
    $("#settingsMessage").textContent="Saved locally. Restart the app if the server was already running.";$("#geminiKey").value="";$("#openaiKey").value="";refreshStatus();
  }catch(e){$("#settingsMessage").textContent=e.message;}finally{b.disabled=false;b.textContent="Save settings";}
};
async function sendPrompt(text){
  if(!text.trim() && !pendingAttachments.length)return;
  const attachments=pendingAttachments.splice(0);renderAttachments();
  const displayText=text.trim() || (attachments.length?"Please inspect the attached file/photo.":"");
  addMessage("user",displayText+(attachments.length?"\n📎 "+attachments.map(a=>a.name).join(", "):""));history.push({role:"user",content:displayText,attachments});saveCurrentChat();
  const waiting=document.createElement("div");waiting.className="message assistant";waiting.textContent="Thinking…";messages.appendChild(waiting);messages.scrollTop=messages.scrollHeight;
  try{const r=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({provider,messages:history,memory:loadMemories().map(m=>m.title+": "+m.body).join("\n"),language:languageMode,webSearch:$("#webSearchToggle").checked})});const d=await r.json();if(!r.ok)throw Error(d.error);
    waiting.remove();addMessage("assistant",d.reply);history.push({role:"assistant",content:d.reply});saveCurrentChat();speakReply(d.reply);
  }catch(e){waiting.remove();addMessage("assistant","Error: "+e.message);}
}
$("#chatForm").onsubmit=e=>{e.preventDefault();const v=$("#prompt").value;$("#prompt").value="";sendPrompt(v);};
async function fileToAttachment(file){if(file.size>8*1024*1024)throw Error(file.name+" is over 8 MB.");const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(",")[1]);r.onerror=reject;r.readAsDataURL(file)});return {name:file.name||"camera-photo",mimeType:file.type||"application/octet-stream",data,preview:file.type.startsWith("image/")?`data:${file.type};base64,${data}`:null}}
function renderAttachments(){$("#attachmentPreview").innerHTML=pendingAttachments.map((a,i)=>`<span class="attachment-chip">${a.preview?`<img src="${a.preview}" alt="">`:"📄"}${escapeHtml(a.name)}<button type="button" data-remove-file="${i}">×</button></span>`).join("");document.querySelectorAll("[data-remove-file]").forEach(b=>b.onclick=()=>{pendingAttachments.splice(+b.dataset.removeFile,1);renderAttachments()})}
async function addFiles(files){try{for(const f of files){if(!["image/jpeg","image/png","image/webp","image/gif","application/pdf","text/plain","text/markdown","text/csv","application/json"].includes(f.type))throw Error("Supported: photos, PDF, TXT, MD, CSV and JSON.");pendingAttachments.push(await fileToAttachment(f))}renderAttachments()}catch(e){addMessage("assistant","Upload error: "+e.message)}}
$("#attachBtn").onclick=()=>$("#filePicker").click();$("#cameraBtn").onclick=()=>$("#cameraPicker").click();
$("#filePicker").onchange=e=>{addFiles(e.target.files);e.target.value=""};$("#cameraPicker").onchange=e=>{addFiles(e.target.files);e.target.value=""};
$("#prompt").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();$("#chatForm").requestSubmit();}};
document.querySelectorAll("[data-prompt]").forEach(b=>b.onclick=()=>sendPrompt(b.dataset.prompt));
const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
$("#micBtn").onclick=()=>{
  if(!SpeechRecognition){addMessage("assistant","Voice input is not supported in this browser. Try Chrome or Edge.");return;}
  const rec=new SpeechRecognition();rec.lang=languageMode === "telugu" ? "te-IN" : "en-IN";rec.interimResults=false;
  $("#micBtn").textContent="🎙…";
  rec.onresult=e=>{$("#prompt").value=e.results[0][0].transcript;};
  rec.onerror=()=>addMessage("assistant","Couldn't capture voice. Please try again.");
  rec.onend=()=>{$("#micBtn").textContent="🎙";};
  rec.start();
};
$("#voiceToggle").onclick=()=>{
  voiceEnabled=!voiceEnabled;
  localStorage.setItem("mai-voice",voiceEnabled?"on":"off");
  if(!voiceEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
  updateVoiceButton();
};
updateVoiceButton();
$("#languageMode").value=languageMode;
$("#languageMode").onchange=e=>{languageMode=e.target.value;localStorage.setItem("mai-language",languageMode);};
$("#webSearchToggle").onchange=e=>{if(e.target.checked && provider!=="gemini"){e.target.checked=false;addMessage("assistant","Web search is currently available with the Gemini provider. Switch to Gemini in Settings to use it.");}};
function load(key){try{return JSON.parse(localStorage.getItem(key)||"[]")}catch{return[]}}
function save(key,v){localStorage.setItem(key,JSON.stringify(v))}
function renderTasks(){const items=load("mai-tasks");$("#taskList").innerHTML=items.map((t,i)=>`<div class="task ${t.done?"done":""}"><input type="checkbox" ${t.done?"checked":""} data-check="${i}"><span>${escapeHtml(t.text)}${t.due?`<small class="task-due">Reminder: ${new Date(t.due).toLocaleString()}</small>`:""}</span><button data-delete="${i}">Delete</button></div>`).join("");
  document.querySelectorAll("[data-check]").forEach(x=>x.onchange=()=>{let a=load("mai-tasks");a[+x.dataset.check].done=x.checked;save("mai-tasks",a);renderTasks();});
  document.querySelectorAll("[data-delete]").forEach(x=>x.onclick=()=>{let a=load("mai-tasks");a.splice(+x.dataset.delete,1);save("mai-tasks",a);renderTasks();});}
$("#taskForm").onsubmit=async e=>{e.preventDefault();let a=load("mai-tasks");const due=$("#taskDue").value;a.push({text:$("#taskInput").value,done:false,due:due?new Date(due).toISOString():null,notified:false});save("mai-tasks",a);$("#taskInput").value="";$("#taskDue").value="";renderTasks();if(due&&"Notification" in window&&Notification.permission==="default")await Notification.requestPermission();};
function checkReminders(){if(!("Notification" in window)||Notification.permission!=="granted")return;let a=load("mai-tasks"),changed=false;for(const t of a){if(t.due&&!t.done&&!t.notified&&new Date(t.due).getTime()<=Date.now()){new Notification("Alexa reminder",{body:t.text});t.notified=true;changed=true;}}if(changed){save("mai-tasks",a);renderTasks();}}
setInterval(checkReminders,15000);checkReminders();
function renderNotes(){const a=load("mai-notes");$("#noteList").innerHTML=a.map((n,i)=>`<div class="note-card"><b>${escapeHtml(n.title)}</b><p>${escapeHtml(n.body)}</p><button data-note-delete="${i}">Delete</button></div>`).join("");
document.querySelectorAll("[data-note-delete]").forEach(x=>x.onclick=()=>{let a=load("mai-notes");a.splice(+x.dataset.noteDelete,1);save("mai-notes",a);renderNotes();});}
$("#noteForm").onsubmit=e=>{e.preventDefault();let a=load("mai-notes");a.unshift({title:$("#noteTitle").value,body:$("#noteBody").value});save("mai-notes",a);$("#noteTitle").value="";$("#noteBody").value="";renderNotes();};
function loadMemories(){return load("mai-memories");}
function renderMemories(){const a=loadMemories();$("#memoryList").innerHTML=a.map((m,i)=>`<div class="note-card"><b>${escapeHtml(m.title)}</b><p>${escapeHtml(m.body)}</p><button data-memory-delete="${i}">Delete</button></div>`).join("")||'<p class="muted">No memories saved yet.</p>';document.querySelectorAll("[data-memory-delete]").forEach(b=>b.onclick=()=>{let x=loadMemories();x.splice(+b.dataset.memoryDelete,1);save("mai-memories",x);renderMemories();});}
$("#memoryForm").onsubmit=e=>{e.preventDefault();let a=loadMemories();a.unshift({title:$("#memoryTitle").value.trim(),body:$("#memoryBody").value.trim()});save("mai-memories",a);$("#memoryTitle").value="";$("#memoryBody").value="";renderMemories();};
let conversationMode=false, activeRecognition=null;
function stopConversation(){conversationMode=false;if(activeRecognition){try{activeRecognition.stop()}catch{}activeRecognition=null;}$("#conversationMode").textContent="◎ Talk";$("#conversationMode").classList.remove("voice-on");}
$("#conversationMode").onclick=()=>{if(conversationMode){stopConversation();return;}if(!SpeechRecognition){addMessage("assistant","Continuous voice conversation needs Chrome or Edge speech recognition support.");return;}conversationMode=true;voiceEnabled=true;localStorage.setItem("mai-voice","on");updateVoiceButton();$("#conversationMode").textContent="■ Stop";$("#conversationMode").classList.add("voice-on");startConversationListening();};
function startConversationListening(){if(!conversationMode||activeRecognition)return;const rec=new SpeechRecognition();activeRecognition=rec;rec.lang=languageMode === "telugu" ? "te-IN" : "en-IN";rec.interimResults=false;rec.continuous=false;rec.onresult=e=>{const heard=e.results?.[0]?.[0]?.transcript||"";if(heard.trim())sendPrompt(heard);};rec.onerror=()=>{};rec.onend=()=>{activeRecognition=null;if(conversationMode)setTimeout(startConversationListening,900);};try{rec.start()}catch{activeRecognition=null;setTimeout(startConversationListening,1200);}}
renderTasks();renderNotes();renderChatHistory();renderMemories();refreshStatus();
