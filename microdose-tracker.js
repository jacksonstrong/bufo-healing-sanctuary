(() => {
 'use strict';
 const $ = id => document.getElementById(id);
 const owner = 'ee5f61fc-bb15-4da6-86fa-f0d45724f33a'; // Same owner as access-admin-schema.sql, never a credential.
 const pageSize = 15;
 const groups = [
  {title:'Participant and day', fields:[
   ['participant_name','Participant name','text',{max:200, required:true}],
   ['entry_date','Date','date',{required:true}],
   ['day_type','Type of entry','select',{required:true, choices:[['dose','Dosing day'],['rest','Rest / non-dosing day']]}]
  ]},
  {title:'Medicine information', dose:true, fields:[
   ['medicine','Medicine type','select',{choices:[['Iboga TA','Iboga TA'],['Huachuma','Huachuma'],['Other','Other / not listed']]}],
   ['medicine_other','Other medicine (if applicable)','text',{max:200}],
   ['amount_reported','Amount and unit actually taken','text',{max:120,help:'Only record what you already took. Do not use this journal to determine an amount.'}],
   ['dose_time','Time dose was taken','time',{}],
   ['notified_marla','Did you notify Marla prior to dosing?','select',{choices:[['yes','Yes'],['no','No'],['not_applicable','Not applicable']]}]
  ]},
  {title:'Pre-dose or morning check-in', fields:[
   ['pre_bp','Blood pressure (optional)','text',{max:40}],
   ['pre_hr','Resting heart rate in bpm (optional)','number',{max:300}],
   ['sleep_quality','Sleep quality (1–10)','rating',{help:'1 = very poor, 10 = excellent'}],
   ['mood','Mood (1–10)','rating',{help:'1 = very low, 10 = very positive'}],
   ['energy','Energy level (1–10)','rating',{help:'1 = very low, 10 = very high'}],
   ['stress','Stress level (1–10)','rating',{help:'1 = very low, 10 = very high'}],
   ['health_changes',' Any changes in medications, supplements or health since your last entry?','textarea',{max:4000}],
   ['intention',"Today's intention",'textarea',{max:4000}]
  ]},
  {title:'Post-dose or later-day observations',fields:[
   ['observation_time','Time of observation','time',{}],
   ['post_bp','Blood pressure (optional)','text',{max:40}],
   ['post_hr','Resting heart rate in bpm (optional)','number',{max:300}],
   ['physical','Physical observations','textarea',{max:4000}],
   ['emotional','Emotional observations','textarea',{max:4000}],
   ['mental','Mental observations','textarea',{max:4000}],
   ['spiritual','Spiritual insights','textarea',{max:4000}],
   ['challenges','Challenges experienced','textarea',{max:4000}],
   ['positive_changes','Breakthroughs or positive changes','textarea',{max:4000}],
   ['unexpected_effects','Any unexpected or uncomfortable effects?','textarea',{max:4000}]
  ]},
  {title:'Daily integration and reflection',fields:[
   ['integration_actions','Integration practices completed today','textarea',{max:4000}],
   ['self_insight','What did you learn about yourself?','textarea',{max:4000}],
   ['patterns','What patterns, thoughts or behaviors are you becoming aware of?','textarea',{max:4000}],
   ['discuss_next','What would you like to discuss during your next integration session?','textarea',{max:4000}],
   ['additional_notes','Additional notes','textarea',{max:4000}]
  ]}
 ];
 const fields = groups.flatMap(group => group.fields);
 const doseFields = groups.find(group => group.dose).fields;
 const create = (tag, text) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; return node; };
 const form = $('microdose-form'), fieldRoot = $('microdose-fields');
 const controls = new Map();
 let session = null, generation = 0, entryId = null, saved = false, dirty = false, busy = false, reviewBusy = false;
 let savedName = '', historyOffset = 0, reviewOffset = 0, historyReady = false;
 const status = text => { $('microdose-status').textContent = text; };
 const reviewStatus = text => { $('microdose-review-status').textContent = text; };
 function localDate() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
 }
 function buildFields() {
  groups.forEach(group => {
   const block = create('fieldset'); block.append(create('legend', group.title));
   if (group.dose) block.id = 'microdose-dose-fields';
   const grid = create('div'); grid.className = 'fields';
   group.fields.forEach(([name,label,type,options]) => {
    const container = create('div'), caption = create('label', label.trim() + (options.required ? ' *' : ''));
    const id = 'microdose-' + name; caption.htmlFor = id; container.append(caption);
    let control;
    if (type === 'select' || type === 'rating') {
     control = create('select'); const empty = create('option', options.required || name === 'medicine' ? 'Choose' : 'Choose (optional)'); empty.value = ''; control.append(empty);
     const choices = type === 'rating' ? Array.from({length:10},(_,i)=>[String(i+1),String(i+1)]) : options.choices;
     choices.forEach(([value,label]) => { const option = create('option', label); option.value = value; control.append(option); });
    } else {
     control = create(type === 'textarea' ? 'textarea' : 'input');
     if (type !== 'textarea') control.type = type;
     if (type === 'number') { control.min = '1'; control.max = String(options.max); control.step = '1'; }
     else if (options.max) control.maxLength = options.max;
    }
    control.id = id; control.name = name; control.required = !!options.required;
    if (name === 'entry_date') control.max = localDate();
    if (options.help) { const help = create('p', options.help); help.className = 'microdose-help'; help.id = id+'-help'; control.setAttribute('aria-describedby',help.id); container.append(control,help); }
    else container.append(control);
    if (type === 'textarea' || name === 'health_changes') { container.style.gridColumn = '1 / -1'; }
    controls.set(name,control); grid.append(container);
   });
   block.append(grid); fieldRoot.append(block);
  });
 }
 buildFields();
 function dayFields() {
  const isDose = controls.get('day_type').value === 'dose';
  $('microdose-dose-fields').hidden = !isDose;
  const other = controls.get('medicine_other');
  const showOther = isDose && controls.get('medicine').value === 'Other';
  other.parentElement.hidden = !showOther;
  doseFields.forEach(([name]) => { const control = controls.get(name); control.disabled = busy || !isDose || (name === 'medicine_other' && !showOther); });
  controls.get('medicine').required = isDose;
  other.required = showOther;
 }
 function fresh() {
  entryId = null; saved = false;
  form.reset();
  controls.get('participant_name').value = savedName;
  controls.get('entry_date').value = localDate();
  controls.get('entry_date').max = localDate();
  controls.get('day_type').value = '';
  $('microdose-form-title').textContent = 'New journal entry';
  dirty = false; dayFields();
 }
 function lock(value) {
  busy = value;
  for (const control of form.elements) control.disabled = value;
  $('microdose-refresh').disabled = value;
  $('microdose-more').disabled = value;
  dayFields();
 }
 function canDiscard() { return !dirty || window.confirm('Discard unsaved changes to this entry? Your saved drafts will still be available.'); }
 function formatError() { return 'We could not complete that step. Check your connection and portal access, then try again. Your unsaved answers are still here.'; }
 async function request(path, {method='GET',data,prefer}={}, expected=generation) {
  const current = session;
  if (!current || expected !== generation) throw new Error('Please sign in again.');
  const config = window.PORTAL_CONFIG;
  const res = await fetch(config.url+path, { method, cache:'no-store', credentials:'omit',
   headers:{apikey:config.publishableKey, Authorization:'Bearer '+current.access_token, 'Content-Type':'application/json', ...(prefer?{Prefer:prefer}:{})},
   body:data === undefined ? undefined : JSON.stringify(data) });
  if (expected !== generation) throw new Error('Session changed.');
  if (!res.ok) throw new Error(formatError());
  const result = res.status === 204 ? null : await res.json();
  if (expected !== generation) throw new Error('Session changed.');
  return result;
 }
 function values() {
  const result = {};
  fields.forEach(([name,,type]) => {
   const element = controls.get(name), raw = element.value.trim();
   result[name] = element.disabled || !raw ? null : (type === 'number' || type === 'rating' ? Number(raw) : raw);
  });
  return result;
 }
 function readRecord(row) {
  form.reset();
  fields.forEach(([name,,type]) => { controls.get(name).value = row[name] == null ? '' : type === 'time' ? String(row[name]).slice(0,5) : String(row[name]); });
  entryId = row.id; saved = true; dirty = false;
  $('microdose-form-title').textContent = 'Continue your draft';
  dayFields();
  form.scrollIntoView({block:'start',behavior:'smooth'});
  controls.get('participant_name').focus({preventScroll:true});
 }
 function labelValue(name, value) {
  if (name === 'day_type') return value === 'dose' ? 'Dosing day' : 'Rest / non-dosing day';
  if (name === 'notified_marla') return ({yes:'Yes',no:'No',not_applicable:'Not applicable'})[value] || value;
  return String(value);
 }
 function renderRow(row, review) {
  const item = create('details'); item.className='microdose-row';
  const head = [row.entry_date||'Undated draft',row.day_type ? labelValue('day_type',row.day_type) : 'New entry',row.status==='draft'?'Draft':'Submitted'];
  if (review) head.unshift(row.participant_name||'Guest');
  item.append(create('summary',head.join(' · ')));
  const dl=create('dl');
  fields.forEach(([name,label]) => {
   if (row[name] !== null && row[name] !== undefined && row[name] !== '') {
    dl.append(create('dt',label.trim()),create('dd',labelValue(name,row[name])));
   }
  });
  item.append(dl);
  if (!review && row.status === 'draft') {
   const button=create('button','Continue draft'); button.type='button'; button.className='btn btn-ghost';
   button.onclick=()=>{ if (!busy && session && canDiscard()) readRecord(row); }; item.append(button);
  }
  return item;
 }
 async function loadHistory(append=false, expected=generation) {
  if (!append) historyOffset=0;
  const list=$('microdose-history');
  const path='/rest/v1/microdose_entries?select=*&guest_id=eq.'+encodeURIComponent(session.user.id)+'&order=created_at.desc,id.desc&limit='+pageSize+'&offset='+historyOffset;
  const rows=await request(path,{},expected);
  if (expected!==generation) return;
  if (!append) list.replaceChildren();
  if (!rows.length && !append) list.append(create('p','Your saved entries will appear here.'));
  rows.forEach(row => list.append(renderRow(row,false)));
  historyOffset+=rows.length; $('microdose-more').hidden=rows.length<pageSize;
  historyReady=true;
 }
 async function loadReview(append=false) {
  if (!session || session.user.id!==owner || reviewBusy) return;
  const expected=generation;
  if (!append) reviewOffset=0;
  reviewBusy=true; $('microdose-review-refresh').disabled=true; $('microdose-review-more').disabled=true;
  reviewStatus('Loading submitted entries…');
  try {
   const rows=await request('/rest/v1/microdose_entries?select=*&status=eq.submitted&order=submitted_at.desc,id.desc&limit='+pageSize+'&offset='+reviewOffset,{},expected);
   if (expected!==generation) return;
   const list=$('microdose-review-list');
   if (!append) list.replaceChildren();
   if (!rows.length && !append) list.append(create('p','No submitted entries yet.'));
   rows.forEach(row=>list.append(renderRow(row,true)));
   reviewOffset+=rows.length; $('microdose-review-more').hidden=rows.length<pageSize; reviewStatus('');
  } catch { if (expected===generation) { $('microdose-review-list').replaceChildren(); $('microdose-review-more').hidden=true; reviewStatus('Submitted entries could not be loaded. Check your access and try again.'); } }
  finally { if (expected===generation) { reviewBusy=false; $('microdose-review-refresh').disabled=false; $('microdose-review-more').disabled=false; } }
 }
 async function initialize() {
  const expected=generation;
  if (!session || busy) return;
  lock(true); status('Loading your journal…');
  try {
   const name=await request('/rest/v1/rpc/microdose_guest_name',{method:'POST',data:{}},expected);
   if (expected!==generation) return;
   savedName=typeof name==='string' ? name : '';
   fresh();
   await loadHistory(false,expected);
   if (expected===generation) { form.hidden=false; status(''); }
  } catch { if (expected===generation) status('Your tracker is not available yet. Please contact Marla or reopen it to retry.'); }
  finally { if (expected===generation) lock(false); }
 }
 async function save(submit) {
  if (!session || busy || !historyReady) return;
  if (submit && !form.reportValidity()) return;
  // Drafts may be incomplete, but must not contain invalid values.
  if (!submit) {
   const invalid=fields.map(([name])=>controls.get(name)).find(control=>!control.disabled && control.value && !control.validity.valid);
   if (invalid) { invalid.reportValidity(); return; }
  }
  const expected=generation;
  const payload=values(); payload.status=submit ? 'submitted' : 'draft';
  if (!entryId) entryId=crypto.randomUUID();
  const id=entryId; const guestId=session.user.id;
  lock(true); status(submit?'Submitting your entry…':'Saving your draft…');
  try {
   let rows;
   {
    // A previous request could have reached the database even if its response was lost.
    const prior=await request('/rest/v1/microdose_entries?select=id,status&id=eq.'+id+'&guest_id=eq.'+guestId,{},expected);
    if (prior.length && prior[0].status==='submitted') {
     savedName=payload.participant_name||savedName; fresh(); status('This entry was already submitted.');
     try { await loadHistory(false,expected); } catch { if(expected===generation) status('This entry was already submitted. Refresh history to see it.'); } return;
    }
    saved=prior.length>0;
   }
   if (saved) rows=await request('/rest/v1/microdose_entries?id=eq.'+id+'&guest_id=eq.'+guestId+'&status=eq.draft',{method:'PATCH',data:payload,prefer:'return=representation'},expected);
   else rows=await request('/rest/v1/microdose_entries',{method:'POST',data:{id,...payload},prefer:'return=representation'},expected);
   if (expected!==generation) return;
   if (!Array.isArray(rows)||rows.length!==1||rows[0].id!==id) throw new Error('Save not confirmed.');
   savedName=payload.participant_name||savedName;
   saved=true; dirty=false;
   if (submit) { fresh(); status('Your entry has been submitted. You can review it below.'); }
   else { $('microdose-form-title').textContent='Continue your draft'; status('Your private draft has been saved. You can return to it later.'); }
   try { await loadHistory(false,expected); }
   catch { if (expected===generation) status('Your entry was saved, but the history could not refresh. Use Refresh history to try again.'); }
  } catch { if (expected===generation) status(formatError()); }
  finally { if (expected===generation) lock(false); }
 }
 async function refresh(append) {
  if (!session || busy) return;
  if (!historyReady) { await initialize(); return; }
  const expected=generation; lock(true);
  try { await loadHistory(append,expected); if(expected===generation) status('History updated.'); }
  catch { if(expected===generation) { $('microdose-history').replaceChildren(); $('microdose-more').hidden=true; status('History could not be loaded. Please try again.'); } }
  finally { if(expected===generation) lock(false); }
 }
 $('microdose-open').onclick=()=>{
  if (!session || busy) return;
  const area=$('microdose-area'), opening=area.hidden;
  area.hidden=!opening; $('microdose-open').setAttribute('aria-expanded',String(opening));
  $('microdose-open').textContent=opening?'Close tracker':'Open your tracker';
  if(opening && !historyReady) initialize();
 };
 form.addEventListener('input',()=>{dirty=true; dayFields();});
 form.addEventListener('change',()=>{dirty=true; dayFields();});
 form.onsubmit=event=>{event.preventDefault(); save(true);};
 $('microdose-draft').onclick=()=>save(false);
 $('microdose-new').onclick=()=>{if (!busy && canDiscard()) {fresh(); status('Ready for a new entry.');}};
 $('microdose-refresh').onclick=()=>refresh(false);
 $('microdose-more').onclick=()=>refresh(true);
 $('microdose-review-refresh').onclick=()=>loadReview(false);
 $('microdose-review-more').onclick=()=>loadReview(true);
 function reset() {
  generation++; session=null; savedName=''; historyReady=false; historyOffset=0; reviewOffset=0;
  lock(false); reviewBusy=false; $('microdose-review-refresh').disabled=false; $('microdose-review-more').disabled=false;
  fresh(); // Clear all health fields, even when a network request is still in progress.
  form.hidden=true; $('microdose-area').hidden=true; $('microdose-open').setAttribute('aria-expanded','false'); $('microdose-open').textContent='Open your tracker';
  $('microdose-history').replaceChildren(); $('microdose-review-list').replaceChildren(); $('microdose-review').hidden=true;
  $('microdose-more').hidden=true; $('microdose-review-more').hidden=true; status(''); reviewStatus('');
 }
 function start(next) {
  reset();
  if (!next?.user?.id || !next.access_token) return;
  session={user:{id:next.user.id},access_token:next.access_token};
  $('microdose-review').hidden=next.user.id!==owner;
 }
 window.MicrodoseTracker={start,reset};
})();
