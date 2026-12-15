// Called by the assessment_attempt_notify Postgres trigger (see
// assessment-schema.sql) right after a facilitator's assessment attempt is
// saved. Sends a results email to the facilitator and a copy to Marla.
// A failure here never undoes the already-saved attempt - the trigger that
// calls this swallows any error.
module.exports = async (req, res) => {
 if (req.method !== 'POST') { res.status(405).json({error:'Method not allowed'}); return; }
 if (req.headers['x-webhook-secret'] !== process.env.ASSESSMENT_EMAIL_SECRET) { res.status(401).json({error:'Unauthorized'}); return; }
 try {
  const data = req.body || {};
  const required = ['facilitator_email','facilitator_name','assessment_title','program_name'];
  if (required.some(key => !data[key])) throw new Error('Missing required fields.');
  const siteName = 'Bufo Healing Sanctuary';
  const statusLabel = data.passed ? 'Passed' : 'Retake Required';
  const chapterLine = data.chapter ? ` (${data.chapter})` : '';
  const submitted = data.submitted_at ? new Date(data.submitted_at).toLocaleString('en-US', {dateStyle:'medium', timeStyle:'short'}) : '';
  const portalLink = 'https://bufohealingsanctuary.com/portal';
  const summaryRows = [
   ['Training program', data.program_name],
   ['Assessment', `${data.assessment_title}${chapterLine}`],
   ['Score', `${data.percent}% (${data.correct_count} of ${data.total_questions} correct)`],
   ['Passing score required', `${data.passing_percent}%`],
   ['Result', statusLabel],
   ['Attempt number', String(data.attempt_number)],
   ['Submitted', submitted],
  ].map(([label, value]) => `<tr><td style="padding:4px 12px 4px 0;color:#555">${label}</td><td style="padding:4px 0"><strong>${value}</strong></td></tr>`).join('');
  const summaryTable = `<table cellpadding="0" cellspacing="0">${summaryRows}</table>`;
  const retakeLine = data.passed ? '' : `<p>You can retake this assessment any time from your <a href="${portalLink}">Facilitator Portal</a>.</p>`;

  const facilitatorHtml = `<p>Hi ${data.facilitator_name},</p>
<p>Here are your results for <strong>${data.assessment_title}</strong>.</p>
${summaryTable}
${retakeLine}
<p><a href="${portalLink}">Return to the Facilitator Portal</a></p>`;

  const adminHtml = `<p>${data.facilitator_name} (${data.facilitator_email}) just completed an assessment.</p>
${summaryTable}`;

  const sends = [
   fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({from: `${siteName} <portal@bufohealingsanctuary.com>`, to: data.facilitator_email, reply_to: 'bufohealingsanctuary@gmail.com',
     subject: `Your results: ${data.assessment_title} (${statusLabel})`, html: facilitatorHtml}),
   }),
  ];
  if (process.env.ASSESSMENT_ADMIN_EMAIL) {
   sends.push(fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({from: `${siteName} <portal@bufohealingsanctuary.com>`, to: process.env.ASSESSMENT_ADMIN_EMAIL,
     subject: `Assessment completed: ${data.facilitator_name} - ${data.assessment_title}`, html: adminHtml}),
   }));
  }
  const results = await Promise.allSettled(sends);
  if (results.every(r => r.status === 'rejected')) throw new Error('All notification emails failed to send.');
  res.status(200).json({});
 } catch (error) {
  res.status(500).json({error: error.message});
 }
};
