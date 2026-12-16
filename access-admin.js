(() => {
 'use strict';
 document.querySelectorAll('.pwd-toggle').forEach(btn=>{
  btn.onclick=()=>{
   const input=document.getElementById(btn.dataset.target);
   const show=input.type==='password';
   input.type=show?'text':'password';
   btn.textContent=show?'Hide':'Show';
   btn.setAttribute('aria-pressed',String(show));
  };
 });
 const $ = id => document.getElementById(id), config = window.PORTAL_CONFIG;
 let token='', generation=0, timer, busy=false;
 const status = message => { $('admin-status').textContent=message; };
 function clear() {
  token='';generation++;clearTimeout(timer);
  $('admin-workspace').hidden=true;$('admin-login').hidden=false;
  $('access-list').replaceChildren();$('access-decision').reset();
  $('admin-password').value='';$('decision-result').textContent='';
  programs=[];questions=[];currentAssessment=null;submissions=[];
  $('assessment-editor').hidden=true;$('submissions-panel').hidden=true;
 }
 let programs=[], questions=[], currentAssessment=null, submissions=[];
 const slugify = s => (s||'').toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80);
 async function call(path, method, body) {
  const version=generation;
  const response=await fetch(config.url+path,{method,
   headers:{apikey:config.publishableKey,'Content-Type':'application/json',Authorization:`Bearer ${token}`,...(method!=='GET'?{Prefer:'return=representation'}:{})},
   body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit'});
  if(version!==generation)throw new Error('Please sign in again.');
  if(!response.ok){let detail='';try{detail=(await response.json()).message||'';}catch{}throw new Error(detail||'This step could not be completed. Check your login and connection.');}
  return response.status===204?null:response.json();
 }
 async function request(path, body, access=token) {
  const version=generation;
  const response=await fetch(config.url+path,{method:body===undefined?'GET':'POST',
   headers:{apikey:config.publishableKey,'Content-Type':'application/json',...(access?{Authorization:`Bearer ${access}`}:{})},
   body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',credentials:'omit'});
  if(version!==generation)throw new Error('Please sign in again.');
  if(!response.ok)throw new Error('This step could not be completed. Check your login and connection. Only Marla can manage access.');
  return response.status===204?null:response.json();
 }
 async function action(task) {
  if(busy)return;busy=true;
  const buttons=[...document.querySelectorAll('.portal button')];buttons.forEach(b=>b.disabled=true);
  try{await task();}catch(error){status(error.message);}finally{busy=false;buttons.forEach(b=>b.disabled=false);}
 }
 async function load() {
  const rows=await request('/rest/v1/access_decisions?select=email,name,access,updated_at&order=updated_at.desc&limit=1000');
  $('access-list').replaceChildren();
  for(const row of rows){
   const card=document.createElement('article');card.className='panel';
   const title=document.createElement('h3');title.textContent=row.name;
   const detail=document.createElement('p');detail.textContent=`${row.email}: ${row.access==='declined'?'Declined / revoked':row.access==='facilitator'?'Facilitator (both portals)':'Guest'}`;
   const edit=document.createElement('button');edit.className='btn btn-ghost';edit.textContent='Change access';
   edit.onclick=()=>{$('person-name').value=row.name;$('person-email').value=row.email;$('person-access').value=row.access;$('person-name').focus();};
   card.append(title,detail,edit);
   if(row.access!=='declined'){
    const resend=document.createElement('button');resend.className='btn btn-ghost';resend.textContent='Resend code';
    resend.onclick=()=>action(async()=>{
     await request('/auth/v1/otp',{email:row.email,create_user:true},'');
     status(`A sign-in code has been resent to ${row.email}.`);
    });
    card.append(resend);
   }
   $('access-list').append(card);
  }
  if(!rows.length)$('access-list').textContent='No saved decisions yet.';
 }
 $('admin-signin').onsubmit=event=>{event.preventDefault();const password=$('admin-password').value;action(async()=>{
  clear();
  let session;
  try{session=await request('/auth/v1/token?grant_type=password',{email:$('admin-email').value.trim(),password},'');}
  finally{$('admin-password').value='';}
  token=session.access_token;
  try{
   const user=await request('/auth/v1/user');
   if(user.id!=='ee5f61fc-bb15-4da6-86fa-f0d45724f33a')throw new Error('Only Marla can manage access.');
   await load();await loadPrograms();await loadAssessmentList();await loadFacilitatorRoster();
   $('admin-login').hidden=true;$('admin-workspace').hidden=false;
   timer=setTimeout(()=>{clear();status('Your session ended. Please sign in again.');},Math.max(0,session.expires_in-30)*1000);
   status('Welcome, Marla. Your access decisions are ready.');
  }catch(error){const access=token;clear();await request('/auth/v1/logout',{},access).catch(()=>{});throw error;}
 });};
 $('access-decision').onsubmit=event=>{event.preventDefault();action(async()=>{
  const person_email=$('person-email').value.trim().toLowerCase(),person_name=$('person-name').value.trim(),chosen_access=$('person-access').value;
  const label=chosen_access==='facilitator'?'Facilitator access to both portals':chosen_access==='guest'?'Guest access only':'Decline or revoke access to both portals';
  if(!confirm(`${label} for ${person_name} (${person_email})?`))return;
  const result=await request('/rest/v1/rpc/manage_sanctuary_access',{person_email,person_name,chosen_access});
  let message=result;
  if(chosen_access!=='declined'){
   try{await request('/auth/v1/otp',{email:person_email,create_user:true},'');message+=' A sign-in code has been emailed to them.';}
   catch{message+=' The sign-in code could not be sent automatically. Use Resend code below.';}
  }
  $('decision-result').textContent=message;status('Access decision saved.');await load();
 });};
 $('admin-refresh').onclick=()=>action(load);
 $('admin-logout').onclick=()=>{const access=token;clear();status('Signed out.');if(access)request('/auth/v1/logout',{},access).catch(()=>{});};
 window.addEventListener('pageshow',event=>{if(event.persisted)clear();});

 // ---- Assessment management ----
 async function loadPrograms(){
  programs=await call('/rest/v1/assessment_programs?select=id,slug,name&order=name.asc&limit=1000','GET');
  $('program-list').replaceChildren();
  for(const p of programs){const li=document.createElement('p');li.textContent=p.name;$('program-list').append(li);}
  if(!programs.length)$('program-list').textContent='No training programs yet. Add one below.';
  for(const select of [$('assign-program'),$('filter-program'),$('meta-program')]){
   const previous=select.value;select.replaceChildren();
   if(select===$('filter-program')){const all=document.createElement('option');all.value='';all.textContent='All programs';select.append(all);}
   for(const p of programs){const option=document.createElement('option');option.value=p.id;option.textContent=p.name;select.append(option);}
   if([...select.options].some(o=>o.value===previous))select.value=previous;
  }
 }
 async function loadFacilitatorRoster(){
  const rows=await call('/rest/v1/facilitators?select=name,active,facilitator_programs(assessment_programs(name))&order=name.asc&limit=1000','GET');
  $('facilitator-roster').replaceChildren();
  if(!rows.length){$('facilitator-roster').textContent='No facilitators yet.';return;}
  for(const r of rows){
   const p=document.createElement('p');
   const names=r.facilitator_programs.map(fp=>fp.assessment_programs.name);
   const program=names.length?names.join(', '):'Not assigned to a program';
   p.textContent=`${r.name} — ${program}${r.active?'':' (inactive)'}`;
   $('facilitator-roster').append(p);
  }
 }
 $('program-form').onsubmit=event=>{event.preventDefault();action(async()=>{
  const name=$('program-name').value.trim();if(!name)throw new Error('Enter a program name.');
  await call('/rest/v1/assessment_programs','POST',{name,slug:slugify(name)});
  $('program-form').reset();await loadPrograms();status('Training program added.');
 });};
 $('assign-program-form').onsubmit=event=>{event.preventDefault();action(async()=>{
  const email=$('assign-email').value.trim(),program_id=$('assign-program').value;
  if(!program_id)throw new Error('Add a training program first.');
  const result=await call('/rest/v1/rpc/admin_add_facilitator_program','POST',{p_email:email,p_program_id:program_id});
  $('assign-result').textContent=result;status('Assignment saved.');
  await loadFacilitatorRoster();
 });};
 $('assign-program-remove').onclick=()=>action(async()=>{
  const email=$('assign-email').value.trim(),program_id=$('assign-program').value;
  if(!email)throw new Error('Enter a facilitator email first.');
  if(!program_id)throw new Error('Choose a training program first.');
  const result=await call('/rest/v1/rpc/admin_remove_facilitator_program','POST',{p_email:email,p_program_id:program_id});
  $('assign-result').textContent=result;status('Assignment removed.');
  await loadFacilitatorRoster();
 });

 function assessmentLink(a){
  const program=programs.find(p=>p.id===a.program_id);
  return `https://bufohealingsanctuary.com/facilitator/assessments/${program?program.slug:'program'}/${a.slug}`;
 }
 async function loadAssessmentList(){
  const programId=$('filter-program').value;
  const filter=programId?`&program_id=eq.${encodeURIComponent(programId)}`:'';
  const rows=await call(`/rest/v1/assessments?select=*,assessment_questions(count)${filter}&assessment_questions.active=eq.true&order=created_at.desc&limit=1000`,'GET');
  $('assessment-admin-list').replaceChildren();
  for(const a of rows){
   const program=programs.find(p=>p.id===a.program_id);
   const card=document.createElement('article');card.className='panel';
   const title=document.createElement('h4');title.textContent=`${a.title}${a.chapter?' - '+a.chapter:''}`;
   const detail=document.createElement('p');detail.textContent=`${program?program.name:'Unknown program'} - ${a.status} - ${a.assessment_questions?.[0]?.count||0} question(s) - passing ${a.passing_percent}%`;
   card.append(title,detail);
   const actions=document.createElement('div');actions.className='actions';
   const edit=document.createElement('button');edit.type='button';edit.className='btn btn-ghost';edit.textContent='Edit';
   edit.onclick=()=>action(()=>openEditor(a));
   const review=document.createElement('button');review.type='button';review.className='btn btn-ghost';review.textContent='Review submissions';
   review.onclick=()=>action(()=>openSubmissions(a));
   actions.append(edit,review);card.append(actions);
   $('assessment-admin-list').append(card);
  }
  if(!rows.length)$('assessment-admin-list').textContent='No assessments yet for this program.';
 }
 $('filter-program').onchange=()=>action(loadAssessmentList);

 function resetEditor(){
  currentAssessment=null;questions=[];
  $('assessment-meta-form').reset();$('meta-passing').value='80';
  $('editor-heading').textContent='New assessment';$('assessment-tools').hidden=true;
  $('meta-result').textContent='';$('questions-result').textContent='';$('import-errors').textContent='';
  $('bulk-import-text').value='';$('assessment-preview').hidden=true;$('assessment-link-preview').textContent='';
  renderQuestionEditor();
 }
 async function openEditor(assessment){
  resetEditor();$('assessment-editor').hidden=false;
  if(!assessment)return;
  currentAssessment=assessment;
  $('editor-heading').textContent='Edit assessment';$('assessment-tools').hidden=false;
  $('meta-program').value=assessment.program_id;$('meta-title').value=assessment.title;
  $('meta-chapter').value=assessment.chapter||'';$('meta-slug').value=assessment.slug;
  $('meta-instructions').value=assessment.instructions||'';$('meta-passing').value=assessment.passing_percent;
  $('meta-randomize').checked=assessment.randomize_choices;$('meta-reveal').checked=assessment.reveal_correct_answers;
  $('assessment-link-preview').textContent=`Link: ${assessmentLink(assessment)}`;
  const rows=await call(`/rest/v1/assessment_questions?assessment_id=eq.${assessment.id}&active=eq.true&select=question_text,question_type,assessment_choices(choice_text,is_correct,active,position)&order=position.asc&assessment_choices.order=position.asc`,'GET');
  questions=rows.map(q=>({question_text:q.question_text,question_type:q.question_type,
   choices:(q.assessment_choices||[]).filter(c=>c.active).map(c=>({choice_text:c.choice_text,is_correct:c.is_correct}))}));
  renderQuestionEditor();
 }
 $('new-assessment').onclick=()=>action(()=>openEditor(null));
 $('close-editor').onclick=()=>{$('assessment-editor').hidden=true;};
 $('meta-title').oninput=()=>{if(!currentAssessment)$('meta-slug').value=slugify($('meta-title').value);};

 $('assessment-meta-form').onsubmit=event=>{event.preventDefault();action(async()=>{
  const body={program_id:$('meta-program').value,title:$('meta-title').value.trim(),
   chapter:$('meta-chapter').value.trim()||null,slug:slugify($('meta-slug').value),
   instructions:$('meta-instructions').value.trim(),passing_percent:Number($('meta-passing').value),
   randomize_choices:$('meta-randomize').checked,reveal_correct_answers:$('meta-reveal').checked};
  if(!body.program_id)throw new Error('Choose a training program.');
  if(currentAssessment){
   const saved=await call(`/rest/v1/assessments?id=eq.${currentAssessment.id}`,'PATCH',body);
   currentAssessment=saved[0];
  }else{
   const saved=await call('/rest/v1/assessments','POST',body);
   currentAssessment=saved[0];$('editor-heading').textContent='Edit assessment';$('assessment-tools').hidden=false;
  }
  $('assessment-link-preview').textContent=`Link: ${assessmentLink(currentAssessment)}`;
  $('meta-result').textContent='Assessment details saved.';await loadAssessmentList();
 });};
 async function setStatus(newStatus){
  if(!currentAssessment)return;
  const saved=await call(`/rest/v1/assessments?id=eq.${currentAssessment.id}`,'PATCH',{status:newStatus});
  currentAssessment=saved[0];status(`Assessment is now ${newStatus}.`);await loadAssessmentList();
 }
 $('publish-assessment').onclick=()=>action(()=>setStatus('published'));
 $('unpublish-assessment').onclick=()=>action(()=>setStatus('draft'));
 $('archive-assessment').onclick=()=>action(()=>setStatus('archived'));
 $('duplicate-assessment').onclick=()=>action(async()=>{
  if(!currentAssessment)return;
  const newTitle=currentAssessment.title+' (copy)',newSlug=slugify(newTitle+'-'+Date.now().toString(36));
  const newId=await call('/rest/v1/rpc/admin_duplicate_assessment','POST',{p_assessment_id:currentAssessment.id,p_new_title:newTitle,p_new_slug:newSlug});
  status('Assessment duplicated as a new draft.');await loadAssessmentList();
  const [fresh]=await call(`/rest/v1/assessments?id=eq.${newId}&select=*`,'GET');await openEditor(fresh);
 });
 $('copy-link').onclick=()=>{
  if(!currentAssessment)return;
  const link=assessmentLink(currentAssessment);
  $('assessment-link-preview').textContent=`Link: ${link}`;
  navigator.clipboard?.writeText(link).then(()=>status('Link copied.')).catch(()=>status('Could not copy automatically. The link is shown above.'));
 };

 function parseBulkAssessment(raw){
  const lines=(raw||'').split(/\r?\n/).map(l=>l.trim()).filter(l=>l.length);
  const errors=[];let meta={title:'',passing:80};const found=[];let current=null;
  for(const line of lines){
   let m;
   if((m=line.match(/^program\s*:\s*(.+)$/i))){meta.program=m[1].trim();continue;}
   if((m=line.match(/^title\s*:\s*(.+)$/i))){meta.title=m[1].trim();continue;}
   if((m=line.match(/^passing\s*score\s*:\s*(\d{1,3})\s*%?$/i))){meta.passing=Math.max(1,Math.min(100,Number(m[1])));continue;}
   if((m=line.match(/^question\s*:\s*(.+)$/i))){current={question_text:m[1].trim(),choices:[],correctLetter:null};found.push(current);continue;}
   if((m=line.match(/^([a-zA-Z])[.)]\s*(.+)$/))){
    if(!current){errors.push(`Found an answer choice "${line}" before any "Question:" line.`);continue;}
    current.choices.push({letter:m[1].toUpperCase(),choice_text:m[2].trim()});continue;
   }
   if((m=line.match(/^correct\s*answer\s*:\s*([a-zA-Z])\b/i))){
    if(!current){errors.push('Found "Correct Answer:" before any "Question:" line.');continue;}
    current.correctLetter=m[1].toUpperCase();continue;
   }
   errors.push(`Line not recognized: "${line}"`);
  }
  if(!meta.title)errors.push('Missing a "Title:" line.');
  if(!found.length)errors.push('No questions found. Each question needs a "Question:" line.');
  const questions=found.map((q,i)=>{
   if(q.choices.length<2)errors.push(`Question ${i+1} needs at least two answer choices.`);
   const letters=q.choices.map(c=>c.letter);
   if(new Set(letters).size!==letters.length)errors.push(`Question ${i+1} has duplicate answer letters.`);
   if(!q.correctLetter)errors.push(`Question ${i+1} is missing a "Correct Answer:" line.`);
   else if(!letters.includes(q.correctLetter))errors.push(`Question ${i+1}'s correct answer "${q.correctLetter}" does not match any of its listed choices.`);
   const isTrueFalse=q.choices.length===2 && q.choices.every(c=>/^(true|false)$/i.test(c.choice_text));
   return{question_text:q.question_text,question_type:isTrueFalse?'true_false':'multiple_choice',
    choices:q.choices.map(c=>({choice_text:c.choice_text,is_correct:c.letter===q.correctLetter}))};
  });
  return{meta,questions,errors};
 }
 $('import-assessment').onclick=()=>{
  const parsed=parseBulkAssessment($('bulk-import-text').value);
  if(parsed.errors.length){$('import-errors').textContent=parsed.errors.join(' ');return;}
  if(questions.length && !confirm('Replace the current question list with the imported questions?'))return;
  $('import-errors').textContent='';
  if(parsed.meta.title && !$('meta-title').value)$('meta-title').value=parsed.meta.title;
  if(parsed.meta.passing)$('meta-passing').value=parsed.meta.passing;
  questions=parsed.questions;renderQuestionEditor();
  status(`Imported ${questions.length} question(s). Review them below before saving.`);
 };

 function renderQuestionEditor(){
  const container=$('question-editor');container.replaceChildren();
  questions.forEach((q,qi)=>{
   const block=document.createElement('div');block.className='panel';
   const qLabel=document.createElement('label');qLabel.textContent='Question text';
   const qText=document.createElement('textarea');qText.value=q.question_text;qText.maxLength=2000;
   qText.oninput=()=>{q.question_text=qText.value;};
   const typeLabel=document.createElement('label');typeLabel.textContent='Question type';
   const typeSelect=document.createElement('select');
   for(const [value,label] of [['multiple_choice','Multiple choice'],['true_false','True or False']]){
    const option=document.createElement('option');option.value=value;option.textContent=label;if(q.question_type===value)option.selected=true;typeSelect.append(option);
   }
   typeSelect.onchange=()=>{q.question_type=typeSelect.value;};
   block.append(qLabel,qText,typeLabel,typeSelect);
   const choiceWrap=document.createElement('div');
   q.choices.forEach((c,ci)=>{
    const row=document.createElement('div');row.className='medicine';
    const correct=document.createElement('input');correct.type='radio';correct.name=`correct-${qi}`;correct.checked=!!c.is_correct;
    correct.setAttribute('aria-label','Correct answer');correct.onchange=()=>{q.choices.forEach(x=>x.is_correct=false);c.is_correct=true;};
    const text=document.createElement('input');text.type='text';text.value=c.choice_text;text.maxLength=500;text.setAttribute('aria-label',`Choice ${ci+1} text`);
    text.oninput=()=>{c.choice_text=text.value;};
    const remove=document.createElement('button');remove.type='button';remove.className='btn btn-ghost';remove.textContent='Remove';
    remove.onclick=()=>{q.choices.splice(ci,1);renderQuestionEditor();};
    row.append(correct,text,remove);choiceWrap.append(row);
   });
   block.append(choiceWrap);
   const addChoice=document.createElement('button');addChoice.type='button';addChoice.className='btn btn-ghost';addChoice.textContent='Add choice';
   addChoice.onclick=()=>{q.choices.push({choice_text:'',is_correct:q.choices.length===0});renderQuestionEditor();};
   const removeQuestion=document.createElement('button');removeQuestion.type='button';removeQuestion.className='btn btn-ghost';removeQuestion.textContent='Remove question';
   removeQuestion.onclick=()=>{questions.splice(qi,1);renderQuestionEditor();};
   const up=document.createElement('button');up.type='button';up.className='btn btn-ghost';up.textContent='Move up';up.disabled=qi===0;
   up.onclick=()=>{[questions[qi-1],questions[qi]]=[questions[qi],questions[qi-1]];renderQuestionEditor();};
   const down=document.createElement('button');down.type='button';down.className='btn btn-ghost';down.textContent='Move down';down.disabled=qi===questions.length-1;
   down.onclick=()=>{[questions[qi+1],questions[qi]]=[questions[qi],questions[qi+1]];renderQuestionEditor();};
   const actions=document.createElement('div');actions.className='actions';actions.append(addChoice,up,down,removeQuestion);
   block.append(actions);container.append(block);
  });
  if(!questions.length)container.textContent='No questions yet. Add one below or import a pasted assessment above.';
 }
 $('add-question').onclick=()=>{questions.push({question_text:'',question_type:'multiple_choice',choices:[{choice_text:'',is_correct:true},{choice_text:'',is_correct:false}]});renderQuestionEditor();};
 $('preview-assessment').onclick=()=>{
  const box=$('assessment-preview');box.replaceChildren();box.hidden=false;
  const heading=document.createElement('h4');heading.textContent=$('meta-title').value||'Untitled assessment';box.append(heading);
  const instructions=document.createElement('p');instructions.textContent=$('meta-instructions').value;box.append(instructions);
  questions.forEach((q,qi)=>{
   const p=document.createElement('p');p.style.fontWeight='600';p.textContent=`Question ${qi+1}. ${q.question_text||'(no question text yet)'}`;box.append(p);
   const ul=document.createElement('ul');for(const c of q.choices){const li=document.createElement('li');li.textContent=c.choice_text||'(empty choice)';ul.append(li);}box.append(ul);
  });
 };
 async function saveQuestions(publish){
  if(!currentAssessment){throw new Error('Save the assessment details first.');}
  if(!questions.length)throw new Error('Add at least one question first.');
  for(const q of questions){
   if(!q.question_text.trim())throw new Error('Every question needs text.');
   if(q.choices.length<2)throw new Error('Every question needs at least two answer choices.');
   if(q.choices.filter(c=>c.is_correct).length!==1)throw new Error('Every question needs exactly one correct answer selected.');
   if(q.choices.some(c=>!c.choice_text.trim()))throw new Error('Every answer choice needs text.');
  }
  await call('/rest/v1/rpc/admin_save_assessment_questions','POST',{p_assessment_id:currentAssessment.id,p_questions:questions});
  if(publish)await setStatus('published');
  $('questions-result').textContent=publish?'Saved and published. Facilitators in this program can now take it.':'Saved as a draft. Not visible to facilitators yet.';
  await openEditor({...currentAssessment,status:publish?'published':currentAssessment.status});
 }
 $('save-draft').onclick=()=>action(()=>saveQuestions(false));
 $('save-publish').onclick=()=>action(()=>saveQuestions(true));

 async function openSubmissions(assessment){
  $('submissions-panel').hidden=false;$('submissions-title').textContent=assessment.title;
  submissions=await call(`/rest/v1/assessment_attempt_details?assessment_id=eq.${assessment.id}&select=*&order=submitted_at.desc&limit=1000`,'GET');
  $('submissions-list').replaceChildren();
  for(const s of submissions){
   const row=document.createElement('p');
   row.textContent=`${s.facilitator_name} - attempt ${s.attempt_number} - ${s.percent}% (${s.correct_count}/${s.total_questions}) - ${s.passed?'Passed':'Retake Required'} - ${new Date(s.submitted_at).toLocaleString()}`;
   $('submissions-list').append(row);
  }
  if(!submissions.length)$('submissions-list').textContent='No submissions yet.';
 }
 $('export-csv').onclick=()=>{
  if(!submissions.length){status('No submissions to export yet.');return;}
  const header=['Facilitator','Attempt','Percent','Correct','Total questions','Passing percent','Status','Submitted'];
  const rows=submissions.map(s=>[s.facilitator_name,s.attempt_number,s.percent,s.correct_count,s.total_questions,s.passing_percent,s.passed?'Passed':'Retake Required',new Date(s.submitted_at).toISOString()]);
  const csv=[header,...rows].map(r=>r.map(v=>`"${String(v).replaceAll('"','""')}"`).join(',')).join('\r\n');
  const blob=new Blob([csv],{type:'text/csv'});const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=`${$('submissions-title').textContent.replace(/[^a-z0-9]+/gi,'-')}-results.csv`;
  document.body.append(a);a.click();a.remove();URL.revokeObjectURL(url);
 };
})();
