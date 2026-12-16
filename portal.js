(() => {
 'use strict';
 const $ = id => document.getElementById(id);
 const config = window.PORTAL_CONFIG || {};
 let token = '', guests = [], selected = null, expiry, entryId = null, editingId = null, extraMedicines = [], busy = false, sessionVersion = 0, pendingEmail = '';
 let myAssessments = [], currentTake = null, takeClientToken = '';
 const chapterPathMatch = location.pathname.match(/^\/facilitator\/assessments\/[^/]+\/([^/]+)\/?$/);
 const deepLinkChapter = chapterPathMatch ? decodeURIComponent(chapterPathMatch[1]) : new URLSearchParams(location.search).get('chapter');
 const status = message => { $('status').textContent = message; };
 const show = (id, yes) => { $(id).hidden = !yes; };
 const value = name => $('entry-form').elements.namedItem(name).value.trim();
 const configured = config.enabled === true && /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.url) && !!config.publishableKey;
 function resetEntry(){
  entryId=null;editingId=null;extraMedicines=[];$('entry-form').reset();
  $('entry-heading').textContent='New ceremony entry';$('save-entry').textContent='Save entry';show('cancel-edit',false);
 }
 function editEntry(row){
  if(busy || (entryId && !confirm('Leave this unsaved entry?')))return;
  resetEntry();editingId=row.id;entryId=row.id;extraMedicines=row.medicines.slice(3);
  const values={date:row.ceremony_date,preparation:row.preparation_minutes,start:row.start_time,end:row.end_time,intention:row.intention,feelings:row.feelings,integration:row.integration};
  for(const [name,content] of Object.entries(values))$('entry-form').elements.namedItem(name).value=content??'';
  row.medicines.slice(0,3).forEach((m,i)=>{for(const name of ['medicine','amount','time'])$('entry-form').elements.namedItem(`${name}${i}`).value=m[name]??'';});
  $('entry-heading').textContent='Edit ceremony entry';$('save-entry').textContent='Save changes';show('cancel-edit',true);$('date').focus();
  status('Editing the saved entry. Choose Save changes when you are ready.');
 }
 function clearSession() {
  sessionVersion++; token=''; guests=[]; selected=null; entryId=null; pendingEmail=''; clearTimeout(expiry);
  myAssessments=[]; currentTake=null; takeClientToken='';
  resetEntry(); $('guest-form').reset(); $('code').value=''; $('search').value='';
  $('guest-list').replaceChildren(); $('history').replaceChildren(); $('account-name').textContent='';
  $('guest-title').textContent=''; $('guest-form').reset(); $('assessment-list').replaceChildren();
  show('email-form',true);show('code-form',false);
  show('workspace',false);show('guest-record',false);show('login',true);
  show('assessment-take',false);show('assessment-result',false);setAssessmentMode(false);
 }
 async function request(path, method='GET', data, authenticated=true) {
  if (!configured || (authenticated && !token)) throw new Error('Please sign in to continue.');
  const requestVersion=sessionVersion;
  const headers={apikey:config.publishableKey,'Content-Type':'application/json'};
  if(authenticated) headers.Authorization=`Bearer ${token}`;
  if(['POST','PATCH'].includes(method) && path.startsWith('/rest/')) headers.Prefer='return=representation';
  const response=await fetch(config.url+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),cache:'no-store',credentials:'omit'});
  if(requestVersion!==sessionVersion)throw new Error('Signed out. Please sign in to continue.');
  if(!response.ok){
   if(response.status===401){clearSession();throw new Error('Your session ended. Please sign in again.');}
   if(response.status===409) throw new Error('This entry may already be saved. Open the guest history before trying again.');
   throw new Error('We could not complete that step. Please check your connection and try again.');
  }
  const result=response.status===204?null:await response.json();
  if(requestVersion!==sessionVersion)throw new Error('Signed out. Please sign in to continue.');
  return result;
 }
 async function action(form, task) {
  if(busy)return;busy=true;
  const controls=[...form.querySelectorAll('button,input,textarea')];
  const states=controls.map(control=>control.disabled);controls.forEach(control=>control.disabled=true);
  try{await task();}catch(error){status(error.message);}finally{busy=false;controls.forEach((control,i)=>control.disabled=states[i]);}
 }
 function renderGuests(){
  const matches=guests.filter(g=>g.name.toLowerCase().includes($('search').value.trim().toLowerCase()));
  $('guest-list').replaceChildren();
  for(const guest of matches){
   const li=document.createElement('li'),button=document.createElement('button');
   button.type='button';button.className='btn btn-ghost';button.textContent=guest.name;
   button.onclick=()=>action($('workspace'),async()=>{
    if(entryId && !confirm('Leave this unsaved entry?'))return;
    selected=guest;resetEntry();
    $('guest-title').textContent=guest.name;show('guest-record',true);
    await history();$('guest-title').focus();status('Guest record opened.');
   });li.append(button);$('guest-list').append(li);
  }
  $('guest-count').textContent=matches.length?`${matches.length} guest${matches.length===1?'':'s'} found.`:'No guests found. Add a guest to begin.';
 }
 async function loadGuests(){guests=await request('/rest/v1/guests?select=id,name&order=name.asc&limit=1000');renderGuests();}

 function setAssessmentMode(active){
  show('assessments-panel',!active);show('school-classroom',!active);show('trainer-documents',!active);
  show('guests-panel',!active);show('guest-record',false);show('dues-section',!active);
 }
 function statusLabel(row){return row.passed_ever?'Passed':row.attempts>0?'Retake Required':'Not Started';}
 async function loadAssessments(){
  myAssessments=await request('/rest/v1/my_assessment_progress?select=*&order=chapter.asc,title.asc&limit=1000');
  $('assessment-list').replaceChildren();
  const deepLink=deepLinkChapter?myAssessments.find(row=>row.slug===deepLinkChapter):null;
  const visible=deepLink?[deepLink]:[];
  for(const row of visible){
   const li=document.createElement('li');const button=document.createElement('button');
   button.type='button';button.className='btn btn-ghost';
   const label=statusLabel(row);
   const score=row.attempts>0?` - highest score ${row.highest_percent}%`:'';
   button.textContent=`${row.title}${row.chapter?' ('+row.chapter+')':''} - ${label}${score}`;
   button.onclick=()=>action($('assessments-panel'),()=>openAssessment(row));
   li.append(button);$('assessment-list').append(li);
  }
  show('assessments-empty',!visible.length);
  $('assessments-empty').textContent=!myAssessments.length
   ?'You are not yet assigned to a training program for assessments. Contact Marla if you expect to see assessments here.'
   :deepLinkChapter && !deepLink
   ?'That assessment link is not part of your assigned training program. Contact Marla if this seems wrong.'
   :'Find the assessment link in that chapter’s training module and open it from there to begin.';
 }
 async function openAssessment(row){
  const data=await request('/rest/v1/rpc/get_assessment_for_facilitator','POST',{p_assessment_id:row.assessment_id});
  currentTake={assessment_id:row.assessment_id,...data};takeClientToken=crypto.randomUUID();
  $('take-title').textContent=data.assessment.title;
  $('take-chapter').textContent=data.assessment.chapter||'';
  $('take-instructions').textContent=data.assessment.instructions||'';
  const isPartial=data.questions.length<data.assessment.total_questions;
  $('take-progress').textContent=isPartial
   ?`This is a retake. Only the ${data.questions.length} question${data.questions.length===1?'':'s'} you have not yet answered correctly are shown below. A cumulative score of ${data.assessment.passing_percent}% or higher across all ${data.assessment.total_questions} questions is needed to pass.`
   :`${data.questions.length} question${data.questions.length===1?'':'s'}. A score of ${data.assessment.passing_percent}% or higher is needed to pass.`;
  const container=$('assessment-questions');container.replaceChildren();
  data.questions.forEach(q=>{
   const fieldset=document.createElement('fieldset');fieldset.className='question-block';
   const legend=document.createElement('legend');
   const number=document.createElement('span');number.className='question-number';number.textContent=`Question ${q.number} of ${data.assessment.total_questions}`;
   const text=document.createElement('span');text.className='question-text';text.textContent=q.question_text;
   legend.append(number,text);fieldset.append(legend);
   for(const c of q.choices){
    const wrap=document.createElement('label');wrap.className='choice-label';
    const radio=document.createElement('input');radio.type='radio';radio.name=`q_${q.id}`;radio.value=c.id;radio.required=true;
    wrap.append(radio,document.createTextNode(c.choice_text));fieldset.append(wrap);
   }
   container.append(fieldset);
  });
  setAssessmentMode(true);show('assessment-take',true);show('assessment-result',false);
  $('take-title').focus();status('Assessment opened. Answer every question, then submit.');
 }
 function renderResult(result,assessmentTitle,chapter){
  $('result-title').textContent=result.passed?'Assessment Passed':'Assessment Not Yet Passed';
  const score=$('result-score');score.replaceChildren();
  const bigPercent=document.createElement('div');bigPercent.className='big-percent';bigPercent.textContent=`${result.percent}%`;
  const pill=document.createElement('span');pill.className=`status-pill ${result.passed?'passed':'retake'}`;pill.textContent=result.passed?'Passed':'Retake Required';
  score.append(bigPercent,pill);
  const summary=$('result-summary');summary.replaceChildren();
  for(const [label,value] of [
   ['Assessment',`${assessmentTitle}${chapter?' ('+chapter+')':''}`],
   ['Score',`${result.percent}% (${result.correct_count} of ${result.total_questions} correct)`],
   ['Passing score required',`${result.passing_percent}%`],
   ['Result',result.passed?'Passed':'Retake Required'],
   ['Attempt number',String(result.attempt_number)],
   ['Submitted',new Date(result.submitted_at).toLocaleString()],
  ]){const p=document.createElement('p');p.textContent=`${label}: ${value}`;summary.append(p);}
  const incorrect=$('result-incorrect');incorrect.replaceChildren();
  const wrong=result.questions.filter(q=>!q.was_correct);
  if(wrong.length){
   const h=document.createElement('h3');h.textContent='Questions answered incorrectly';incorrect.append(h);
   for(const q of wrong){
    const p=document.createElement('p');
    const number=document.createElement('span');number.className='question-number';number.textContent=`Question ${q.number}`;
    p.append(number,document.createTextNode(q.correct_choice_text?`${q.question_text} (Correct answer: ${q.correct_choice_text})`:q.question_text));
    incorrect.append(p);
   }
  }
  const message=$('result-message');message.replaceChildren();
  const h=document.createElement('h3');
  const p1=document.createElement('p');const p2=document.createElement('p');
  if(result.passed){
   h.textContent='Assessment Passed';
   p1.textContent='Congratulations! You have successfully passed this assessment and demonstrated your understanding of the chapter material.';
   p2.textContent='You may now continue to the next chapter of your facilitator training.';
   show('retake-assessment',false);
  }else{
   h.textContent='Assessment Not Yet Passed';
   p1.textContent=`A minimum score of ${result.passing_percent}% is required to successfully complete this assessment.`;
   p2.textContent='Please revisit the chapter material, review the questions you answered incorrectly and retake the assessment when you are ready.';
   show('retake-assessment',true);
  }
  message.append(h,p1,p2);
  show('assessment-take',false);show('assessment-result',true);$('result-title').focus();
 }
 $('assessment-form').onsubmit=e=>{e.preventDefault();action($('assessment-form'),async()=>{
  const answers=currentTake.questions.map(q=>{
   const checked=$('assessment-form').querySelector(`input[name="q_${q.id}"]:checked`);
   if(!checked)throw new Error('Please answer every question before submitting.');
   return{question_id:q.id,choice_id:checked.value};
  });
  const result=await request('/rest/v1/rpc/submit_assessment_attempt','POST',{p_assessment_id:currentTake.assessment_id,p_answers:answers,p_client_token:takeClientToken});
  renderResult(result,currentTake.assessment.title,currentTake.assessment.chapter);
  await loadAssessments();
 });};
 $('cancel-assessment').onclick=()=>{if(busy)return;show('assessment-take',false);setAssessmentMode(false);status('Returned to your assessment list.');};
 $('retake-assessment').onclick=()=>action($('assessment-result'),()=>openAssessment({assessment_id:currentTake.assessment_id}));
 $('return-portal').onclick=()=>{show('assessment-take',false);show('assessment-result',false);setAssessmentMode(false);loadAssessments();status('Returned to your facilitator portal.');};
 async function history(){
  $('history').replaceChildren();
  const rows=await request(`/rest/v1/ceremonies?guest_id=eq.${encodeURIComponent(selected.id)}&select=*&order=ceremony_date.desc,created_at.desc&limit=1000`);
  for(const row of rows){
   const article=document.createElement('article');article.className='entry';
   const heading=document.createElement('h3');heading.textContent=row.ceremony_date;article.append(heading);
   const lines=[['Preparation time',row.preparation_minutes==null?'':`${row.preparation_minutes} minutes`],['Ceremony start',row.start_time],['Ceremony end',row.end_time],['Intention / before',row.intention],
    ...row.medicines.map(m=>['Medicine',[m.medicine,m.amount,m.time].filter(Boolean).join(' · ')]),['Guest feelings',row.feelings],['Integration',row.integration]];
   for(const [label,content] of lines){if(content){const p=document.createElement('p');p.textContent=`${label}: ${content}`;article.append(p);}}
   const edit=document.createElement('button');edit.type='button';edit.className='btn btn-ghost';edit.textContent='Edit entry';edit.onclick=()=>editEntry(row);article.append(edit);
   $('history').append(article);
  }
  $('history-note').textContent=rows.length?'Saved entries, newest first.':'No entries yet for this guest.';
 }
 $('email-form').onsubmit=e=>{e.preventDefault();action($('email-form'),async()=>{
  const email=$('email').value.trim();if(!email)throw new Error('Enter your email first.');
  await request('/auth/v1/otp','POST',{email,create_user:false},false);
  pendingEmail=email;show('email-form',false);show('code-form',true);
  status('If this email is approved, a sign-in code is on its way. Check your inbox and spam folder.');
  $('code').focus();
 });};
 $('resend').onclick=()=>action($('code-form'),async()=>{
  if(!pendingEmail)throw new Error('Enter your email first.');
  await request('/auth/v1/otp','POST',{email:pendingEmail,create_user:false},false);
  status('A new code is on its way. Check your inbox and spam folder.');
 });
 $('code-form').onsubmit=e=>{e.preventDefault();action($('code-form'),async()=>{
  let session;
  try{session=await request('/auth/v1/verify','POST',{email:pendingEmail,token:$('code').value.trim(),type:'email'},false);}finally{$('code').value='';}
  token=session.access_token;
  try{
   const authUser=await request('/auth/v1/user');
   const profiles=await request(`/rest/v1/facilitators?select=name,active&id=eq.${authUser.id}`);
   if(profiles.length!==1 || !profiles[0].active)throw new Error('Your facilitator access is not active. Please contact Marla.');
   $('account-name').textContent=profiles[0].name;
   await loadGuests();await loadAssessments();show('login',false);show('workspace',true);
   expiry=setTimeout(()=>{clearSession();status('Your session ended. Please sign in again.');},Math.max(0,(session.expires_in-30)*1000));
   const deepLink=deepLinkChapter?myAssessments.find(row=>row.slug===deepLinkChapter):null;
   if(deepLinkChapter && deepLink)await openAssessment(deepLink);
   else if(deepLinkChapter)status('That assessment link is not part of your assigned training program. Contact Marla if this seems wrong.');
   else status('Welcome. Your guest list is ready.');
  }catch(error){clearSession();throw error;}
 });};
 $('logout').onclick=async()=>{const pending=token?request('/auth/v1/logout','POST'):Promise.resolve();clearSession();try{await pending;}catch{}status('Signed out.');};
 $('search').oninput=renderGuests;
 $('guest-form').onsubmit=e=>{e.preventDefault();action($('guest-form'),async()=>{
  const name=$('guest-name').value.trim();if(!name)throw new Error('Please enter the guest’s name.');
  if(guests.some(g=>g.name.toLowerCase()===name.toLowerCase()))throw new Error('That name is already in your list. Open the existing guest record.');
  await request('/rest/v1/guests','POST',{name});$('guest-form').reset();await loadGuests();status('Guest added. Select their name to open the tracker.');
 });};
 $('entry-form').oninput=()=>{entryId ||= crypto.randomUUID();};
 $('cancel-edit').onclick=()=>{if(!busy && confirm('Discard changes to this entry?')){resetEntry();status('Changes discarded. The saved entry is unchanged.');}};
 $('entry-form').onsubmit=e=>{e.preventDefault();action($('entry-form'),async()=>{
  if(!selected)throw new Error('Select a guest first.');
  const medicines=[0,1,2].map(i=>({medicine:value(`medicine${i}`),amount:value(`amount${i}`),time:value(`time${i}`)})).filter(m=>m.medicine||m.amount||m.time).concat(extraMedicines);
  if(!medicines.length||medicines.some(m=>!m.medicine))throw new Error('Enter a medicine name for each amount or time recorded.');
  entryId ||= crypto.randomUUID();
  const data={ceremony_date:value('date'),intention:value('intention'),preparation_minutes:value('preparation')===''?null:Number(value('preparation')),start_time:value('start')||null,end_time:value('end')||null,medicines,feelings:value('feelings'),integration:value('integration')};
  if(editingId){
   const saved=await request(`/rest/v1/ceremonies?id=eq.${encodeURIComponent(editingId)}&guest_id=eq.${encodeURIComponent(selected.id)}`,'PATCH',data);
   if(!Array.isArray(saved)||saved.length!==1)throw new Error('Changes were not saved. Your access may have changed. Please contact Marla.');
  }else await request('/rest/v1/ceremonies','POST',{id:entryId,guest_id:selected.id,...data});
  resetEntry();status('Entry saved.');await history();
 });};
 window.addEventListener('beforeunload',e=>{if(entryId){e.preventDefault();e.returnValue='';}});
 window.addEventListener('pageshow',e=>{if(e.persisted){clearSession();status('Please sign in again.');}});
 if(!configured){$('email-form').querySelector('fieldset').disabled=true;status('Facilitator sign-in is being prepared. Please check back soon.');}
})();
