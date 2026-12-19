/* Mocked browser check; no real Supabase, Calendly, guest info or secrets.
   Run from the repository root: node tracker-working/test-microdose.cjs
   Requires Playwright and a Chromium executable (CHROMIUM_PATH if not /usr/bin/chromium). */
const {chromium}=require('playwright');
const http=require('node:http'), fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const A='d8fbd251-2d5e-4b78-a211-01f100000001', B='d8fbd251-2d5e-4b78-a211-01f100000002', OWNER='ee5f61fc-bb15-4da6-86fa-f0d45724f33a';
const rows=[];
let identity=A, failSave=false, loseSubmitResponse=false;
const config="window.PORTAL_CONFIG={guestEnabled:true,url:'https://mock.supabase.test',publishableKey:'mock'};";
const server=http.createServer((req,res)=>{
 const name=new URL(req.url,'http://local').pathname;
 if(name==='/portal-config.js'){res.setHeader('content-type','text/javascript');return res.end(config);}
 const file=path.join(root,name==='/'?'guest-portal.html':name.slice(1));
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end('');}
 res.setHeader('content-type', name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');
 res.end(fs.readFileSync(file));
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
   const req=route.request(), url=new URL(req.url());
   if(url.hostname==='127.0.0.1') return route.continue();
   if(url.hostname!=='mock.supabase.test') return route.abort();
   const reply=(json,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(json),headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS'}});
   if(req.method()==='OPTIONS') return reply({});
   if(url.pathname==='/auth/v1/otp')return reply({});
   if(url.pathname==='/auth/v1/verify')return reply({access_token:'mock-'+identity,user:{id:identity},expires_in:3600});
   if(url.pathname==='/auth/v1/logout')return reply({});
   const id=(req.headers().authorization||'').slice(12);
   if(url.pathname==='/rest/v1/guest_members')return reply([{active:true}]);
   if(url.pathname==='/rest/v1/facilitators')return reply([{active:id===OWNER}]);
   if(url.pathname==='/rest/v1/rpc/microdose_guest_name')return reply(id===A?'Test Guest A':id===B?'Test Guest B':'Marla');
   if(url.pathname!=='/rest/v1/microdose_entries')return reply({},404);
   const data=req.postDataJSON();
   const filter=record=> (id===record.guest_id||(id===OWNER&&record.status==='submitted')) &&
    ['id','guest_id','status'].every(key=>!url.searchParams.has(key)||url.searchParams.get(key)==='eq.'+record[key]);
   if(req.method()==='GET')return reply(rows.filter(filter).slice(Number(url.searchParams.get('offset')||0),Number(url.searchParams.get('offset')||0)+Number(url.searchParams.get('limit')||100)));
   if(failSave){failSave=false;return reply({},500);}
   if(req.method()==='POST'){
    const row={...data,guest_id:id,created_at:new Date().toISOString()}; rows.push(row);
    if(loseSubmitResponse&&row.status==='submitted'){loseSubmitResponse=false;return reply({},500);}
    return reply([row],201);
   }
   if(req.method()==='PATCH'){
    const row=rows.find(record=>record.guest_id===id&&record.status==='draft'&&filter(record));
    if(!row)return reply([]);
    Object.assign(row,data);
    if(loseSubmitResponse&&row.status==='submitted'){loseSubmitResponse=false;return reply({},500);}
    return reply([row]);
   }
   return reply({},400);
  });
  await page.goto('http://127.0.0.1:'+server.address().port+'/guest-portal.html');
  async function login(as) {
   identity=as;
   await page.locator('#guest-email').fill('test@example.invalid');
   await page.locator('#guest-email-form button[type=submit]').click();
   await page.locator('#guest-code').fill('123456');
   await page.locator('#guest-code-form button[type=submit]').click();
   await page.locator('#guest-content').waitFor({state:'visible'});
  }
  async function openJournal(){
   await page.locator('#microdose-open').click();
   await page.locator('#microdose-form').waitFor({state:'visible'});
  }
  async function waitStatus(pattern) {await page.waitForFunction(pattern=>document.querySelector('#microdose-status').textContent.includes(pattern),pattern);}
  await login(A);
  assert.equal(await page.locator('#microdose-card a').getAttribute('href'),'https://calendly.com/bufohealingsanctuary/integration-coaching-');
  await openJournal();
  assert.equal(await page.locator('#microdose-participant_name').inputValue(),'Test Guest A');
  await page.locator('#microdose-day_type').selectOption('dose');
  assert.equal(await page.locator('#microdose-dose-fields').isVisible(),true);
  await page.locator('#microdose-medicine').selectOption('Other');
  assert.equal(await page.locator('#microdose-medicine_other').isVisible(),true);
  await page.locator('#microdose-medicine_other').fill('Synthetic test');
  await page.locator('#microdose-day_type').selectOption('rest');
  assert.equal(await page.locator('#microdose-dose-fields').isVisible(),false);
  await page.locator('#microdose-sleep_quality').selectOption('8');
  await page.locator('#microdose-intention').fill('<img src=x onerror=alert(1)> Synthetic reflection');
  failSave=true;
  await page.locator('#microdose-draft').click(); await waitStatus('unsaved answers');
  assert.match(await page.locator('#microdose-intention').inputValue(),/Synthetic reflection/);
  await page.locator('#microdose-draft').click(); await waitStatus('private draft has been saved');
  assert.equal(rows.length,1); assert.equal(rows[0].medicine,null); assert.equal(rows[0].sleep_quality,8);
  await page.locator('#guest-logout').click();
  assert.equal(await page.locator('#microdose-intention').inputValue(),'');
  assert.equal(await page.locator('#microdose-history').textContent(),'');
  await login(A); await openJournal();
  await page.locator('#microdose-history summary').click();
  assert.equal(await page.locator('#microdose-history img').count(),0);
  await page.getByRole('button',{name:'Continue draft'}).click();
  assert.match(await page.locator('#microdose-intention').inputValue(),/Synthetic reflection/);
  loseSubmitResponse=true;
  await page.locator('#microdose-submit').click(); await waitStatus('unsaved answers');
  await page.locator('#microdose-submit').click(); await waitStatus('already submitted');
  assert.equal(rows.length,1); assert.equal(rows[0].status,'submitted');
  await page.locator('#microdose-day_type').selectOption('rest'); await page.locator('#microdose-draft').click(); await waitStatus('private draft has been saved');
  await page.locator('#guest-logout').click();
  await login(B); await openJournal();
  assert.match(await page.locator('#microdose-history').textContent(),/saved entries will appear/);
  assert.equal(await page.locator('#microdose-review').isVisible(),false);
  await page.locator('#guest-logout').click(); await login(OWNER);
  await page.locator('#microdose-review-refresh').click();
  await page.locator('#microdose-review-list summary').waitFor();
  assert.equal(await page.locator('#microdose-review-list summary').count(),1);
  assert.match(await page.locator('#microdose-review-list summary').textContent(),/Test Guest A.*Submitted/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('#guest-logout').click();
  assert.equal(await page.locator('#microdose-review-list').textContent(),'');
  assert.deepEqual(errors,[]);
  console.log('PASS: mock sign-in, responsive layout, prefill, conditional fields, failed save, private draft resume, submit recovery, history, owner review, logout, calendar URL');
 }finally {await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
