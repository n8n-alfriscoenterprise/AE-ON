// ════════════════════════════════════════════════════════
// MY HR — each employee's own attendance standing + expected
// salary for the current semi-monthly cutoff (1–15 / 16–end).
// Read-only: the numbers are computed server-side from the
// Attendance sheet and the employee's Daily Rate.
// ════════════════════════════════════════════════════════
let _hrOffset = 0;    // 0 = current cutoff, -1 = previous, …
let _hrBusy   = false;
let _hrReqs   = { advances: [], leaves: [], reimbursements: [] };
let _hrPolicy = null;                          // leave rules for this account
let _hrTemp   = false;    // on-call staff file no leave
let _hrViewAs = null;   // admin viewing/acting on another employee's record

// `asEmployee` lets an admin open someone else's record and act for them.
function openHR(asEmployee){
  showScreen('hr-screen');
  updateFabVisibility();
  _hrViewAs = (asEmployee && asEmployee !== currentUser.username) ? asEmployee : null;
  _hrOffset = 0;
  _hrLoad();
}

// Whose record is on screen (admin may be viewing another employee's)
function _hrSubject(){ return _hrViewAs || currentUser.username; }

function closeHR(){
  if(currentUser && currentUser.role === 'driver') showDriver();
  else showHome();
}

function hrShiftPeriod(dir){
  // dir −1 = older cutoff, +1 = newer. Never go past the current one.
  const next = _hrOffset + dir;
  if(next > 0) return;
  _hrOffset = next;
  _hrLoad();
}

async function _hrLoad(){
  if(_hrBusy) return;
  _hrBusy = true;
  const content = document.getElementById('hr-content');
  if(content) content.innerHTML = '<div class="hr-loading">Loading your record…</div>';
  const nextBtn = document.getElementById('hr-next-btn');
  if(nextBtn) nextBtn.disabled = (_hrOffset >= 0);
  try{
    // Pay record + own requests in parallel — one wait, not two
    const [r, rq] = await Promise.all([
      api({ action:'getMyHR', username: _hrSubject(), offset: _hrOffset }),
      api({ action:'getHRRequests', username: _hrSubject(),
            role: _hrViewAs ? 'staff' : currentUser.role })
        .catch(function(){ return { status:'error' }; })
    ]);
    _hrReqs = (rq && rq.status==='ok')
      ? { advances: rq.advances||[], leaves: rq.leaves||[], reimbursements: rq.reimbursements||[],
          reports: rq.reports||[] }
      : { advances: [], leaves: [], reimbursements: [], reports: [] };
    if(r.status === 'ok'){ _hrPolicy = r.leavePolicy || null; _hrRender(r); }
    else if(content) content.innerHTML = '<div class="hr-empty">Could not load your HR record.</div>';
  }catch(e){
    if(content) content.innerHTML = '<div class="hr-empty">Network error — check your connection.</div>';
  }
  _hrBusy = false;
  const nb = document.getElementById('hr-next-btn');
  if(nb) nb.disabled = (_hrOffset >= 0);
}

// Admin-typed notes reach this screen as text, never as markup
function _hrEsc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
// Each advance / reimbursement as its own row, dated. An employee seeing money
// come off their pay should be able to tell exactly which request it was and
// when they asked for it — especially when it was carried over from before.
function _hrItemRows(items, label, sign){
  return (items||[]).map(function(it){
    const d = String(it.requestedAt||'').slice(0,10);
    const when = d ? (typeof phDate==='function' ? phDate(d) : d) : 'no date recorded';
    return '<div class="hr-pay-row ' + (sign === '+' ? 'add' : 'ded') + '">'
      + '<span>' + label
        + ' <span style="font-size:10px;color:#6b7a86;font-weight:600">' + when + '</span>'
        + (it.carriedOver
            ? ' <span class="hr-carry">↪ from ' + _hrEsc(it.fromCutoff || 'earlier') + '</span>'
            : '')
        + (it.note ? ' <span style="color:#8a949c;font-weight:400;font-size:10px">· '
                     + _hrEsc(it.note) + '</span>' : '')
      + '</span><span>' + sign + ' ' + _hrPeso(it.amount) + '</span></div>';
  }).join('');
}

function _hrPeso(n){
  return '₱' + Number(n||0).toLocaleString('en-PH',{minimumFractionDigits:2, maximumFractionDigits:2});
}

function _hrMins(m){
  const h = Math.floor(m/60), r = Math.round(m%60);
  return h ? h+'h'+(r?' '+r+'m':'') : r+'m';
}

function _hrTime12(t){
  if(!t) return '—';
  const p = t.split(':'); let h = parseInt(p[0],10); const m = p[1];
  const ap = h>=12 ? 'PM' : 'AM'; h = h%12 || 12;
  return h + ':' + m + ' ' + ap;
}

function _hrRender(d){
  const el = document.getElementById('hr-content');
  const lbl = document.getElementById('hr-period-label');
  if(lbl) lbl.textContent = d.period || '';
  if(!el) return;

  const hourly = d.payType === 'hourly';
  _hrTemp = d.payType === 'temp';

  // Admin acting on someone else's record — make that unmistakable
  let html = _hrViewAs
    ? '<div class="hr-viewas">👤 Viewing <strong>'+_hrViewAs+'</strong>’s record as Admin. '
      + 'Anything you file here is recorded for them, by you.'
      + '<button class="hr-viewas-exit" onclick="openHR()">Back to mine</button></div>'
    : '';

  if(d.closed){
    html += '<div class="hr-closed">🔒 <strong>Final payslip</strong> — closed '
      + (typeof phDate==='function'?phDate(d.closed.at.slice(0,10)):d.closed.at)
      + '. It will not change unless Admin reopens it.</div>';
    html += _hrReceiptBlock(d);
  }
  // Payslip waiting on a different cutoff from the one on screen
  if(d.toConfirm && !_hrViewAs && d.toConfirm.offset !== _hrOffset){
    html += '<button class="hr-recv-nudge" onclick="hrShiftPeriod('+(d.toConfirm.offset - _hrOffset)+')">'
      + '💰 Confirm your pay for <strong>'+_hrEsc(d.toConfirm.label)+'</strong> ›</button>';
  }

  // ── Attendance standing (hourly counts hours & full days instead of late/half) ──
  html += '<div class="hr-card">'
    + '<div class="hr-card-title">Attendance standing'
      + (hourly ? ' <span style="color:#7B1FA2">· paid hourly</span>' : '')
      + (d.scheduleName ? ' <span style="color:#888;font-weight:600">· '+d.scheduleName
          +' '+d.scheduleStart+'–'+d.scheduleEnd+'</span>' : '') + '</div>'
    + '<div class="hr-stat-grid">'
    + (hourly
      ? '<div class="hr-stat days"><span class="hr-stat-val">'+d.daysWorked+'</span><span class="hr-stat-lbl">Days</span></div>'
        + '<div class="hr-stat ok"><span class="hr-stat-val">'+(d.fullDays||0)+'</span><span class="hr-stat-lbl">Full days</span></div>'
        + '<div class="hr-stat days"><span class="hr-stat-val">'+(d.hoursPaid||0)+'</span><span class="hr-stat-lbl">Hours</span></div>'
        + '<div class="hr-stat half"><span class="hr-stat-val">'+(d.incompleteDays||0)+'</span><span class="hr-stat-lbl">No out</span></div>'
      : '<div class="hr-stat days"><span class="hr-stat-val">'+d.daysWorked+'</span><span class="hr-stat-lbl">Days</span></div>'
        + '<div class="hr-stat ok"><span class="hr-stat-val">'+Math.max(0,d.daysWorked-d.lateDays-d.halfDays)+'</span><span class="hr-stat-lbl">On time</span></div>'
        + '<div class="hr-stat late"><span class="hr-stat-val">'+d.lateDays+'</span><span class="hr-stat-lbl">Late</span></div>'
        + '<div class="hr-stat half"><span class="hr-stat-val">'+d.halfDays+'</span><span class="hr-stat-lbl">Half day</span></div>')
    + '</div>'
    + (hourly && d.incompleteDays > 0
        ? '<div class="hr-note" style="color:#C0392B"><strong>'+d.incompleteDays+' day'+(d.incompleteDays!==1?'s':'')
          +' missing a time-out</strong> — those days pay ₱0.00 until corrected. Ask Admin to fix them.</div>' : '')
    + (hourly && d.otHours > 0
        ? '<div class="hr-note">Worked outside the duty window: <strong>'+d.otHours+' hour'+(d.otHours!==1?'s':'')
          +'</strong> (not automatically paid).</div>' : '')
    + (!hourly && d.lateMinutes > 0
        ? '<div class="hr-note">Total time late this cutoff: <strong>'+d.lateMinutes+' minute'+(d.lateMinutes!==1?'s':'')+'</strong>.</div>'
        : '')
    + (hourly
        ? '<div class="hr-note">You’re paid for the hours you actually clock, so there’s no late penalty — '
          + 'pause any time you have no tasks and your paid time stops until you resume.</div>' : '')
    + '</div>';

  if(_hrTemp){
    html += '<div class="hr-note">On call: you are paid the full daily rate for each day you are called in and clock in.</div>';
  }

  // ── Expected salary (only when a rate is on file) ──
  if(!d.rateSet){
    html += '<div class="hr-card">'
      + '<div class="hr-card-title">Expected salary</div>'
      + '<div class="hr-norate">Your daily rate isn’t set yet, so pay can’t be estimated. '
      + 'Please ask Admin to add it to your staff record — your attendance above is already being tracked.</div>'
      + '</div>';
  } else {
    html += '<div class="hr-card">'
      + '<div class="hr-card-title">'+(d.closed?'Payslip':'Expected salary — estimate')+'</div>'
      + (hourly
        ? '<div class="hr-pay-row"><span>Hourly rate ('+_hrPeso(d.dailyRate)+' ÷ '+d.stdHours+'h)</span><span>'+_hrPeso(d.hourlyRate)+'</span></div>'
          + '<div class="hr-pay-row"><span>Hours worked ('+(d.hoursPaid||0)+'h × rate)</span><span>'+_hrPeso(d.gross)+'</span></div>'
        : '<div class="hr-pay-row"><span>Daily rate</span><span>'+_hrPeso(d.dailyRate)+'</span></div>'
          + '<div class="hr-pay-row"><span>Basic ('+d.daysWorked+' day'+(d.daysWorked!==1?'s':'')+' × rate)</span><span>'+_hrPeso(d.gross)+'</span></div>')
      + (d.allowance > 0
          ? '<div class="hr-pay-row add"><span>Allowance ('+d.daysWorked+' × '+_hrPeso(d.allowanceRate)+')</span><span>+ '+_hrPeso(d.allowance)+'</span></div>' : '')
      + (d.extraLines||[]).map(function(x){
          return '<div class="hr-pay-row'+(x.amount?' add':'')+'"><span>'+_hrEsc(x.label)
            + (x.pct?' '+x.pct+'%':'')+' <span style="font-size:10px;color:#6b7a86;font-weight:600">'
            + (typeof phDate==='function'?phDate(x.date):x.date)+'</span></span><span>'
            + (x.amount<0?'− ':'+ ')+_hrPeso(Math.abs(x.amount))+'</span></div>'; }).join('')
      + (d.otPay > 0 ? '<div class="hr-pay-row add"><span>Overtime ('+_hrMins(d.otMinutes)+')</span><span>+ '
          + _hrPeso(d.otPay)+'</span></div>' : '')
      + (d.unpaidMinutes > 0 && (d.showUnpaid || currentUser.role==='admin')
          ? '<div class="hr-pay-row"><span>Extra time not paid</span><span>'+_hrMins(d.unpaidMinutes)+'</span></div>' : '')
      + ((d.reimbursementItems && d.reimbursementItems.length)
          ? _hrItemRows(d.reimbursementItems, 'Reimbursement', '+')
          : (d.reimbursement > 0
              ? '<div class="hr-pay-row add"><span>Reimbursements</span><span>+ '+_hrPeso(d.reimbursement)+'</span></div>' : ''))
      // Extras added by admin — one line each, with the reason they gave.
      // Nothing renders in the usual case where there are none.
      + ((d.additionalPayItems||[]).map(function(ap){
          return '<div class="hr-pay-row add"><span>'+_hrEsc(ap.type)
            + (ap.note ? ' <span style="color:#6b7a86;font-weight:400">· '+_hrEsc(ap.note)+'</span>' : '')
            + '</span><span>+ '+_hrPeso(ap.amount)+'</span></div>';
        }).join(''))
      + (d.lateDeduction > 0
          ? '<div class="hr-pay-row ded"><span>Late deductions</span><span>− '+_hrPeso(d.lateDeduction)+'</span></div>' : '')
      + (d.undertimeDeduction > 0
          ? '<div class="hr-pay-row ded"><span>Undertime ('+d.undertimeMinutes+' min)</span><span>− '+_hrPeso(d.undertimeDeduction)+'</span></div>' : '')
      + (d.halfDayDeduction > 0
          ? '<div class="hr-pay-row ded"><span>Half-day deductions</span><span>− '+_hrPeso(d.halfDayDeduction)+'</span></div>' : '')
      // Deductions entered by admin — always with the reason they gave, so the
      // employee can see exactly what was taken and why.
      + ((d.manualDeductionItems||[]).map(function(dd){
          return '<div class="hr-pay-row ded"><span>'+_hrEsc(dd.type)
            + ' <span style="font-size:10px;color:#6b7a86;font-weight:600">'+dd.date+'</span>'
            + (dd.note ? '<br><span style="color:#8a949c;font-weight:400;font-size:10.5px">'
                         + _hrEsc(dd.note) + '</span>' : '')
            + '</span><span>− '+_hrPeso(dd.amount)+'</span></div>';
        }).join(''))
      + ((d.advanceItems && d.advanceItems.length)
          ? _hrItemRows(d.advanceItems, 'Cash advance', '−')
          : (d.cashAdvance > 0
              ? '<div class="hr-pay-row ded"><span>Cash advance'
                + (d.advanceSettled > 0 && !d.advanceOutstanding ? ' <span style="font-size:10px;color:#888">(deducted)</span>' : '')
                + '</span><span>− '+_hrPeso(d.cashAdvance)+'</span></div>' : ''))
      + '<div class="hr-pay-total"><span>'+(d.closed?'Net pay':'Expected pay')+'</span><span>'+_hrPeso(d.expected)+'</span></div>'
      + (d.shortfall > 0
          ? '<div class="hr-note warn">Deductions this cutoff came to '+_hrPeso(d.shortfall)
            + ' more than your pay. Your pay shows as zero rather than a negative amount — '
            + 'please speak with Admin about the balance.</div>'
          : '')
      + (d.closed ? '' : '<div class="hr-note">Estimate only, based on time records so far this cutoff ('+d.startDate+' to '+d.endDate+'). '
      + 'Final pay is confirmed by Admin.</div>')
      + '</div>';
  }

  // ── Daily breakdown ──
  html += '<div class="hr-card"><div class="hr-card-title">Daily record</div>';
  if(!d.days || !d.days.length){
    html += '<div class="hr-empty">No attendance recorded for this cutoff.</div>';
  } else {
    html += '<table class="hr-day-table"><thead><tr>'
      + '<th>Date</th><th>In</th><th>Out</th><th>Status</th>'
      + (d.rateSet ? '<th class="r">Day pay</th>' : '')
      + '</tr></thead><tbody>';
    d.days.forEach(function(day){
      // Missing/invalid punches are the loudest signal for hourly staff
      const bad    = day.incomplete === true;
      const adj    = day.adjustment;
      const isHalf = /half/i.test(day.status), isLate = /late/i.test(day.status);
      const cls = adj ? 'half' : bad ? 'half' : isHalf ? 'half' : isLate ? 'late' : 'ok';
      const label = (bad && !adj) ? '⚠ '+day.status : day.status;
      html += '<tr>'
        + '<td>'+(typeof phDate==='function' ? phDate(day.date) : day.date)+'</td>'
        + '<td>'+_hrTime12(day.timeIn)+'</td>'
        + '<td>'+_hrTime12(day.timeOut)+'</td>'
        + '<td><span class="hr-flag '+cls+'">'+label+'</span>'
          + (day.ot > 0 ? '<div style="font-size:10px;color:#7B1FA2;margin-top:2px">+'+day.ot+'h beyond duty</div>' : '')
          + (adj
              ? (adj.response
                  ? '<div class="hr-adj-reply">💬 You answered: “'+adj.response+'”</div>'
                  : '<button class="hr-adj-btn" onclick="openRespondModal(\''+adj.id+'\',\''
                      +String(adj.reason).replace(/'/g,"\\'").replace(/"/g,'&quot;')+'\')">✍ Answer this</button>')
              : '')
          + '<button class="hr-report-link" onclick="openReportModal(\''+day.date+'\')">⚠ Report</button>'
          + '</td>'
        + (d.rateSet ? '<td class="r">'+_hrPeso(day.pay)+'</td>' : '')
        + '</tr>';
    });
    html += '</tbody></table>';
  }
  html += '</div>';

  // ── Problems I reported, and Admin's answers ──
  html += _hrRenderReports();

  // ── Requests: actions + my own history ──
  html += _hrRenderRequests();

  el.innerHTML = html;
}

// ── CASH ADVANCE & LEAVE REQUESTS (employee side) ────────────
function _hrStatusPill(st){
  const s = String(st||'Pending');
  const cls = s==='Approved' ? 'appr' : s==='Rejected' ? 'rej' : 'pend';
  return '<span class="hr-req-status '+cls+'">'+s+'</span>';
}

function _hrRenderRequests(){
  const adv = _hrReqs.advances || [], lv = _hrReqs.leaves || [], rb = _hrReqs.reimbursements || [];
  let html = '<div class="hr-card">'
    + '<div class="hr-card-title">Requests</div>'
    + '<div class="hr-req-actions">'
      + '<button class="hr-req-btn adv" onclick="openCashAdvanceModal()">💵 Cash Advance</button>'
      + (_hrTemp ? '' : '<button class="hr-req-btn lv" onclick="openLeaveModal()">🌴 Leave</button>')
      + '<button class="hr-req-btn rmb" onclick="openReimburseModal()">🧾 Reimbursement</button>'
    + '</div>';

  if(!adv.length && !lv.length && !rb.length){
    html += '<div class="hr-note">No requests yet. Anything you submit goes to Admin for approval and appears here.</div>';
    return html + '</div>';
  }

  rb.slice(0,6).forEach(function(x){
    html += '<div class="hr-req-row">'
      + '<div class="hr-req-main">'
        + '<div class="hr-req-title">🧾 '+x.category+' · <strong>'+_hrPeso(x.amount)+'</strong>'
          + (x.paid ? ' <span class="hr-req-settled">paid</span>' : '')
          + (x.receipt && x.receipt.indexOf('http')===0
              ? ' <a href="'+x.receipt+'" target="_blank" rel="noopener" style="font-size:10px">receipt</a>' : '') + '</div>'
        + '<div class="hr-req-meta">'+(typeof phDate==='function'?phDate(x.expenseDate):x.expenseDate)
          + (x.resolvedBy ? ' · by '+x.resolvedBy : '') + '</div>'
        + '<div class="hr-req-reason">“'+x.description+'”</div>'
      + '</div>' + _hrStatusPill(x.status)
    + '</div>';
  });

  adv.slice(0,6).forEach(function(a){
    html += '<div class="hr-req-row">'
      + '<div class="hr-req-main">'
        + '<div class="hr-req-title">💵 Cash advance · <strong>'+_hrPeso(a.amount)+'</strong>'
          + (a.settled ? ' <span class="hr-req-settled">settled</span>' : '') + '</div>'
        + '<div class="hr-req-meta">'+(typeof phDate==='function'?phDate(a.requestedAt.slice(0,10)):a.requestedAt)
          + (a.resolvedBy ? ' · by '+a.resolvedBy : '') + '</div>'
        + '<div class="hr-req-reason">“'+a.reason+'”</div>'
      + '</div>' + _hrStatusPill(a.status)
    + '</div>';
  });

  lv.slice(0,6).forEach(function(l){
    const range = (typeof phDate==='function'?phDate(l.startDate):l.startDate)
      + (l.endDate!==l.startDate ? ' – '+(typeof phDate==='function'?phDate(l.endDate):l.endDate) : '');
    html += '<div class="hr-req-row">'
      + '<div class="hr-req-main">'
        + '<div class="hr-req-title">🌴 '+l.leaveType+' · <strong>'+l.days+' day'+(l.days!==1?'s':'')+'</strong></div>'
        + '<div class="hr-req-meta">'+range+(l.resolvedBy ? ' · by '+l.resolvedBy : '')+'</div>'
        + '<div class="hr-req-reason">“'+l.reason+'”</div>'
      + '</div>' + _hrStatusPill(l.status)
    + '</div>';
  });

  return html + '</div>';
}

// ── "I RECEIVED MY PAY" ──────────────────────────────────────────
let _hrPayslip = null;     // the closed payslip on screen

function _hrReceiptBlock(d){
  _hrPayslip = d;
  if(d.received){
    return '<div class="hr-closed">✅ Pay received — confirmed '
      + (typeof phDate==='function'?phDate(d.received.slice(0,10)):d.received)+'.</div>';
  }
  if(!(d.expected > 0)) return '';
  if(_hrViewAs) return '<div class="hr-note warn">Not yet confirmed by '+_hrEsc(_hrViewAs)+'.</div>';
  return '<button class="hr-recv-btn" id="hr-recv-btn" onclick="confirmPayReceived()">✅ I received '
    + _hrPeso(d.expected)+'</button>'
    + '<button class="hr-recv-wrong" onclick="openReportModal(\'\');'
    + 'document.getElementById(\'rpt-category\').value=\'Pay amount\'">Not what I got? Report it</button>';
}

async function confirmPayReceived(){
  const d = _hrPayslip;
  if(!d || _hrViewAs) return;
  if(!confirm('Confirm you received '+_hrPeso(d.expected)+' for '+d.period+'?\n\nOnly confirm once you have the money.')) return;
  const btn = document.getElementById('hr-recv-btn');
  btn.disabled = true; btn.textContent = 'Saving…';
  try{
    const r = await api({ action:'confirmPayReceived', username: currentUser.username,
      by: currentUser.username, offset: _hrOffset, amount: d.expected });
    if(r.status==='ok') showToast('Thank you — recorded ✓','success',4000);
    else showToast(r.msg || 'Could not save', 'error', 5000);
    await _hrLoad();
  }catch(e){
    showToast('Network error — not saved. Please try again.','error',5000);
    btn.disabled = false; btn.textContent = '✅ I received '+_hrPeso(d.expected);
  }
}

// ── REPORT A PROBLEM ─────────────────────────────────────────────
function _hrRenderReports(){
  // Admin's own request list carries everyone's, so narrow to this record
  const who  = String(_hrSubject()).toLowerCase();
  const mine = (_hrReqs.reports||[]).filter(function(x){
    return String(x.employee).toLowerCase() === who;
  });
  let html = '<div class="hr-card">'
    + '<div class="hr-card-title">Something wrong?</div>'
    + '<button class="hr-report-btn" onclick="openReportModal(\'\')">⚠ Report a problem</button>';
  if(!mine.length){
    return html + '<div class="hr-note">Wrong time, missing day or a pay question? '
      + 'Send it here and Admin’s answer shows up in this box.</div></div>';
  }
  const open = mine.filter(function(x){ return x.status==='Open'; });
  const done = mine.filter(function(x){ return x.status!=='Open'; }).slice(0,6);
  open.concat(done).forEach(function(x){
    const cls = x.status==='Open' ? 'pend' : x.status==='Fixed' ? 'appr' : 'rej';
    html += '<div class="hr-req-row"><div class="hr-req-main">'
      + '<div class="hr-req-title">'+_hrEsc(x.category)
        + (x.workDate ? ' · '+(typeof phDate==='function'?phDate(x.workDate):x.workDate) : '')+'</div>'
      + '<div class="hr-req-meta">Sent '+(typeof phDate==='function'?phDate(x.createdAt.slice(0,10)):x.createdAt)+'</div>'
      + '<div class="hr-req-reason">“'+_hrEsc(x.message)+'”</div>'
      + (x.reply ? '<div class="hr-adj-reply">💬 '+_hrEsc(x.repliedBy||'Admin')+': '+_hrEsc(x.reply)+'</div>' : '')
      + '</div><span class="hr-req-status '+cls+'">'+_hrEsc(x.status)+'</span></div>';
  });
  return html + '</div>';
}

function openReportModal(workDate){
  document.getElementById('rpt-date').value = workDate || '';
  document.getElementById('rpt-date').max = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Manila'});
  document.getElementById('rpt-category').value = workDate ? 'Wrong time in / out' : '';
  document.getElementById('rpt-text').value = '';
  document.getElementById('rpt-err').textContent = '';
  document.getElementById('report-modal').style.display = 'flex';
}
function closeReportModal(){
  document.getElementById('report-modal').style.display = 'none';
}
async function submitReport(){
  const err = document.getElementById('rpt-err');
  const btn = document.getElementById('rpt-save-btn');
  err.textContent = '';
  const category = document.getElementById('rpt-category').value;
  const message  = document.getElementById('rpt-text').value.trim();
  if(!category){ err.textContent = 'Pick what is wrong.'; return; }
  if(!message){ err.textContent = 'Describe the problem.'; return; }
  btn.disabled = true; btn.textContent = 'Sending…';
  try{
    const r = await api({ action:'submitHRReport', employee:_hrSubject(),
      filedBy: currentUser.username, category: category, message: message,
      workDate: document.getElementById('rpt-date').value });
    if(r.status==='ok'){
      closeReportModal();
      showToast('Report sent to Admin ✓','success',4500);
      await _hrLoad();
    } else { err.textContent = r.msg || 'Could not send.'; }
  }catch(e){ err.textContent = 'Network error: '+e.message; }
  btn.disabled = false; btn.textContent = '📨 Send Report';
}

// ── ANSWER A HELD / VOIDED DAY ───────────────────────────────────
let _respondAdjId = null;
function openRespondModal(adjustmentId, reason){
  _respondAdjId = adjustmentId;
  document.getElementById('resp-reason').textContent = reason || '';
  document.getElementById('resp-text').value = '';
  document.getElementById('resp-err').textContent = '';
  document.getElementById('respond-modal').style.display = 'flex';
}
function closeRespondModal(){
  document.getElementById('respond-modal').style.display = 'none';
  _respondAdjId = null;
}
async function submitAdjResponse(){
  const err = document.getElementById('resp-err');
  const btn = document.getElementById('resp-save-btn');
  err.textContent = '';
  const text = document.getElementById('resp-text').value.trim();
  if(!text){ err.textContent = 'Please write your answer.'; return; }
  btn.disabled = true; btn.textContent = 'Sending…';
  try{
    const r = await api({ action:'respondPayAdjustment', adjustmentId: _respondAdjId,
                          response: text, by: currentUser.username });
    if(r.status==='ok'){
      closeRespondModal();
      showToast('Your answer was sent to Admin ✓','success',4500);
      await _hrLoad();
    } else { err.textContent = 'Error: '+(r.msg||'Could not send'); }
  }catch(e){ err.textContent = 'Network error: '+e.message; }
  btn.disabled = false; btn.textContent = '📨 Send Answer';
}

function openCashAdvanceModal(){
  document.getElementById('ca-amount').value = '';
  document.getElementById('ca-reason').value = '';
  document.getElementById('ca-err').textContent = '';
  document.getElementById('cash-advance-modal').style.display = 'flex';
}
function closeCashAdvanceModal(){
  document.getElementById('cash-advance-modal').style.display = 'none';
}

async function submitCashAdvance(){
  const err = document.getElementById('ca-err');
  const btn = document.getElementById('ca-save-btn');
  err.textContent = '';
  const amount = Number(document.getElementById('ca-amount').value) || 0;
  const reason = document.getElementById('ca-reason').value.trim();
  if(amount <= 0){ err.textContent = 'Enter the amount you need.'; return; }
  if(!reason){ err.textContent = 'Please give a reason.'; return; }
  btn.disabled = true; btn.textContent = 'Sending…';
  try{
    const r = await api({ action:'submitCashAdvance', requestedBy: _hrSubject(),
                          amount: amount, reason: reason });
    if(r.status === 'ok'){
      closeCashAdvanceModal();
      showToast('Cash advance request sent to Admin 📨','success',4500);
      await _hrLoad();
    } else { err.textContent = 'Error: ' + (r.msg||'Could not send'); }
  }catch(e){ err.textContent = 'Network error: ' + e.message; }
  btn.disabled = false; btn.textContent = '📨 Submit Request';
}

// ── REIMBURSEMENT REQUEST ────────────────────────────────────────
let _rmbPhoto = '';
function openReimburseModal(){
  const today = (_hrPolicy && _hrPolicy.today)
    || ((typeof phToday==='function') ? phToday() : new Date().toLocaleDateString('sv-SE'));
  document.getElementById('rmb-amount').value = '';
  document.getElementById('rmb-category').value = 'Fuel';
  document.getElementById('rmb-date').value = today;
  document.getElementById('rmb-date').max = today;      // no future expenses
  document.getElementById('rmb-desc').value = '';
  document.getElementById('rmb-err').textContent = '';
  _rmbPhoto = '';
  const lbl = document.getElementById('rmb-photo-label');
  if(lbl) lbl.textContent = '📷 Attach receipt photo (optional)';
  const fi = document.getElementById('rmb-photo-input');
  if(fi) fi.value = '';
  document.getElementById('reimburse-modal').style.display = 'flex';
}
function closeReimburseModal(){
  document.getElementById('reimburse-modal').style.display = 'none';
}

// Compress the receipt the same way as attendance selfies so uploads stay light
function onRmbPhoto(input){
  const file = input.files && input.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onerror = function(){ showToast('Could not read that photo','error'); };
  reader.onload = function(e){
    const img = new Image();
    img.onerror = function(){ showToast('Photo looks corrupted — try again','error'); };
    img.onload = function(){
      const scale = Math.min(1, 900 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width*scale); cv.height = Math.round(img.height*scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      _rmbPhoto = cv.toDataURL('image/jpeg', 0.7);
      const lbl = document.getElementById('rmb-photo-label');
      if(lbl) lbl.textContent = '✓ Receipt attached — tap to replace';
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
  input.value = '';
}

async function submitReimbursement(){
  const err = document.getElementById('rmb-err');
  const btn = document.getElementById('rmb-save-btn');
  err.textContent = '';
  const amount = Number(document.getElementById('rmb-amount').value) || 0;
  const desc   = document.getElementById('rmb-desc').value.trim();
  const date   = document.getElementById('rmb-date').value;
  if(amount <= 0){ err.textContent = 'Enter the amount you paid.'; return; }
  if(!date){ err.textContent = 'Pick the date of the expense.'; return; }
  if(!desc){ err.textContent = 'Describe what the expense was for.'; return; }
  btn.disabled = true; btn.textContent = 'Sending…';
  try{
    const r = await api({ action:'submitReimbursement', requestedBy: _hrSubject(),
      amount: amount, category: document.getElementById('rmb-category').value,
      expenseDate: date, description: desc, receipt: _rmbPhoto });
    if(r.status === 'ok'){
      closeReimburseModal();
      showToast('Reimbursement sent to Admin 🧾','success',4500);
      await _hrLoad();
    } else { err.textContent = 'Error: ' + (r.msg||'Could not send'); }
  }catch(e){ err.textContent = 'Network error: ' + e.message; }
  btn.disabled = false; btn.textContent = '📨 Submit Request';
}

function openLeaveModal(){
  const p = _hrPolicy || {};
  const today = p.today || ((typeof phToday==='function') ? phToday() : new Date().toLocaleDateString('sv-SE'));
  // Only the types this account may file (shared logins → Unpaid Leave only)
  const types = (p.types && p.types.length) ? p.types
              : ['Sick Leave','Vacation Leave','Emergency Leave','Unpaid Leave'];
  const sel = document.getElementById('lv-type');
  sel.innerHTML = types.map(function(t){ return '<option value="'+t+'">'+t+'</option>'; }).join('');
  const genericNote = document.getElementById('lv-generic-note');
  if(genericNote){
    genericNote.style.display = p.isGeneric ? 'block' : 'none';
    genericNote.textContent = 'This is a shared account, so only Unpaid Leave can be filed. '
      + 'Named employee accounts can file sick, vacation and emergency leave.';
  }
  document.getElementById('lv-start').value = today;
  document.getElementById('lv-end').value   = today;
  document.getElementById('lv-reason').value = '';
  document.getElementById('lv-err').textContent = '';
  onLeaveTypeChange();
  document.getElementById('leave-modal').style.display = 'flex';
}

// Applies the filing window for the chosen type — same rules the server enforces
function onLeaveTypeChange(){
  const p = _hrPolicy || {};
  const type  = document.getElementById('lv-type').value;
  const start = document.getElementById('lv-start');
  const end   = document.getElementById('lv-end');
  const note  = document.getElementById('lv-rule-note');
  const today = p.today || start.value;
  start.min = ''; start.max = ''; end.min = ''; end.max = '';

  if(type === 'Emergency Leave'){
    start.min = today; start.max = today;
    if(start.value !== today){ start.value = today; if(end.value < today) end.value = today; }
    end.min = today;
    if(note) note.innerHTML = '⚡ Emergency Leave is filed <strong>on the day itself</strong> — '
      + 'the start date is locked to today. Limit: <strong>'+(p.emergencyPerMonth||1)
      + ' per month</strong>.';
  } else if(type === 'Vacation Leave'){
    const earliest = p.vacationEarliest || today;
    start.min = earliest; end.min = earliest;
    if(start.value < earliest){ start.value = earliest; end.value = earliest; }
    if(note) note.innerHTML = '🗓 Vacation Leave needs <strong>'+(p.vacationNoticeDays||14)
      + ' days notice</strong> — the earliest you can start is <strong>'+earliest+'</strong>.';
  } else if(type === 'Sick Leave'){
    if(note) note.innerHTML = '🩺 Sick Leave is <strong>approved automatically</strong>, but you must '
      + '<strong>present a medical certificate</strong> to Admin.';
  } else {
    if(note) note.innerHTML = '📄 Unpaid Leave is recorded as an absence with a reason — '
      + 'those days are simply not paid.';
  }
  _lvUpdateDays();
}
function closeLeaveModal(){
  document.getElementById('leave-modal').style.display = 'none';
}

// Live day count so the employee sees exactly what they're asking for
function _lvUpdateDays(){
  const s = document.getElementById('lv-start').value;
  const e = document.getElementById('lv-end').value;
  const note = document.getElementById('lv-days-note');
  if(!note) return;
  if(!s || !e || e < s){ note.textContent = ''; return; }
  const days = Math.round((new Date(e+'T00:00:00') - new Date(s+'T00:00:00'))/86400000) + 1;
  note.textContent = days + ' day' + (days!==1?'s':'') + ' requested';
}

async function submitLeaveRequest(){
  const err = document.getElementById('lv-err');
  const btn = document.getElementById('lv-save-btn');
  err.textContent = '';
  const leaveType = document.getElementById('lv-type').value;
  const startDate = document.getElementById('lv-start').value;
  const endDate   = document.getElementById('lv-end').value;
  const reason    = document.getElementById('lv-reason').value.trim();
  if(!startDate || !endDate){ err.textContent = 'Pick your leave dates.'; return; }
  if(endDate < startDate){ err.textContent = 'End date cannot be before the start date.'; return; }
  if(!reason){ err.textContent = 'Please give a reason.'; return; }
  btn.disabled = true; btn.textContent = 'Sending…';
  try{
    const r = await api({ action:'submitLeaveRequest', requestedBy: _hrSubject(),
                          leaveType, startDate, endDate, reason });
    if(r.status === 'ok'){
      closeLeaveModal();
      if(r.autoApproved){
        showToast('Sick Leave approved ✓ — remember to present your medical certificate','success',7000);
      } else {
        showToast('Leave request sent to Admin 📨','success',4500);
      }
      await _hrLoad();
    } else { err.textContent = 'Error: ' + (r.msg||'Could not send'); }
  }catch(e){ err.textContent = 'Network error: ' + e.message; }
  btn.disabled = false; btn.textContent = '📨 Submit Request';
}

// ════════════════════════════════════════════════════════
// WORK CALENDAR — holidays in red. Everyone can view; admin
// taps a date to edit and sets the pay multipliers.
// ════════════════════════════════════════════════════════
let _cal = null;                 // { holidays, rules, defaults, presetYears }
let _calMonth = '';              // yyyy-MM on screen
let _calPick = '';               // date being edited
let _calWho  = '';               // employee whose duty days are shown ('' = holidays)
let _calDuty = null;             // { weekly, dates } for _calWho
const CAL_CLASS = { 'Regular':'reg', 'Special Non-Working':'snw', 'Special Working':'sw',
  'Company Special Working Holiday':'co' };
const CAL_MONTHS = ['January','February','March','April','May','June','July','August',
  'September','October','November','December'];
const CAL_RATES = [
  ['regWorked','Regular holiday, worked'], ['regRest','Regular holiday on rest day, worked'],
  ['regUnworked','Regular holiday, not worked'], ['snwWorked','Special non-working, worked'],
  ['snwRest','Special non-working on rest day'], ['swWorked','Special working, worked'],
  ['swRest','Special working on rest day'], ['ordRest','Ordinary rest day, worked'],
  ['compWorked','Company holiday, worked'], ['compRest','Company holiday on rest day, worked'],
  ['otOrdinary','Overtime, ordinary day'], ['otPremium','Overtime on holiday or rest day']];

function _calAdmin(){ return !!currentUser && currentUser.role === 'admin'; }

async function openCalendar(){
  _calMonth = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Manila'}).slice(0,7);
  _calPick = ''; _cal = null; _calWho = ''; _calDuty = null;
  document.getElementById('cal-body').innerHTML = '<div class="hr-loading">Loading calendar…</div>';
  document.getElementById('cal-modal').style.display = 'flex';
  await _calLoad();
}
function closeCalendar(){ document.getElementById('cal-modal').style.display = 'none'; }

async function _calLoad(){
  try{
    const r = await api({ action:'getCalendar' });
    if(r.status !== 'ok') throw new Error(r.msg || 'Could not load');
    _cal = r;
    if(_calWho){
      const dr = await api({ action:'getDuty', employee:_calWho });
      if(dr.status === 'ok') _calDuty = dr.duty;
    }
    _calRender();
  }catch(e){
    document.getElementById('cal-body').innerHTML =
      '<div class="hr-empty">Could not load the calendar: '+_hrEsc(e.message)+'</div>';
  }
}

function calShift(n){
  const y = +_calMonth.slice(0,4), m = +_calMonth.slice(5,7) - 1 + n;
  _calMonth = new Date(Date.UTC(y, m, 1)).toISOString().slice(0,7);
  _calPick = ''; _calRender();
}
function _calWeeklyOff(date){
  let days = [];
  (_calDuty ? _calDuty.weekly : []).forEach(function(w){ if(w.from <= date) days = w.days; });
  return days.indexOf(new Date(date+'T00:00:00Z').getUTCDay()) >= 0;
}
function _calIsOff(date){
  const one = _calDuty && _calDuty.dates[date];
  return one ? one === 'OFF' : _calWeeklyOff(date);
}

async function calWho(name){
  _calWho = name; _calPick = ''; _calDuty = null;
  if(name){
    try{
      const r = await api({ action:'getDuty', employee:name });
      if(r.status !== 'ok') throw new Error(r.msg || 'Could not load');
      if(_calWho !== name) return;            // a newer pick is loading
      _calDuty = r.duty;
    }catch(e){ showToast('Could not load duty days','error'); _calWho = ''; }
  }
  _calRender();
}
// One tap flips a date between duty and day off for the chosen person
function calToggle(date){
  const off = !_calIsOff(date);
  const duty = off === _calWeeklyOff(date) ? '' : (off ? 'OFF' : 'DUTY');
  _calSend({ action:'setDutyDay', employee:_calWho, date:date, duty:duty },
    off ? 'Day off set' : 'Duty day set');
}
function calSaveDaysOff(){
  const days = Array.from(document.querySelectorAll('.cal-wk:checked')).map(function(x){ return Number(x.value); });
  if(days.length > 6){ showToast('Leave at least one duty day','warning'); return; }
  _calSend({ action:'saveDaysOff', employee:_calWho, days:days }, 'Days off saved ✓');
}

function calPick(date){
  if(!_calAdmin()) return;
  if(_calWho){ if(_calDuty) calToggle(date); return; }
  _calPick = date; _calRender();
  const f = document.getElementById('cal-form');
  if(f) f.scrollIntoView({block:'nearest'});
}

function _calRender(){
  const y = +_calMonth.slice(0,4), m = +_calMonth.slice(5,7);
  const first = new Date(Date.UTC(y, m-1, 1)).getUTCDay();
  const days  = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Manila'});
  const map = {};
  // Staff only see a limited company holiday if it includes them
  const shown = _cal.holidays.filter(function(h){ return _calFor(h, _calWho || (_calAdmin() ? '' : currentUser.username)); });
  shown.forEach(function(h){ map[h.date] = h; });

  let html = '<div class="cal-nav"><button class="hr-per-btn" onclick="calShift(-1)">‹</button>'
    + '<strong>'+CAL_MONTHS[m-1]+' '+y+'</strong>'
    + '<button class="hr-per-btn" onclick="calShift(1)">›</button></div>'
    + _calWhoHtml()
    + '<div class="cal-grid">'
    + ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(function(d){ return '<div class="cal-dow">'+d+'</div>'; }).join('');
  for(let i=0;i<first;i++) html += '<div></div>';
  for(let d=1; d<=days; d++){
    const date = _calMonth + '-' + ('0'+d).slice(-2);
    const h = map[date];
    const off = !!_calDuty && _calIsOff(date);
    html += '<button class="cal-day'+(h?' '+(CAL_CLASS[h.type]||'reg'):'')+(date===today?' today':'')
      + (date===_calPick?' picked':'')+(off?' off':'')+(_calDuty&&_calDuty.dates[date]?' changed':'')+'"'+(h?' title="'+_hrEsc(h.name+' · '+h.type)+'"':'')
      + ' onclick="calPick(\''+date+'\')">'+d+(off?'<small>OFF</small>':'')+'</button>';
  }
  html += '</div><div class="cal-legend"><span class="cal-key reg"></span>Regular'
    + '<span class="cal-key snw"></span>Special non-working<span class="cal-key sw"></span>Special working<span class="cal-key co"></span>Company'
    + (_calWho ? '<span class="cal-key off"></span>Day off · dot = changed date' : '')+'</div>';

  const inMonth = shown.filter(function(h){ return h.date.slice(0,7) === _calMonth; });
  html += inMonth.length
    ? inMonth.map(function(h){
        return '<div class="cal-item"'+(_calWho?'':' onclick="calPick(\''+h.date+'\')"')+'><strong>'+(+h.date.slice(8))+'</strong>'
          + '<span>'+_hrEsc(h.name)+'<br><small>'+_hrEsc(h.type)
          + (_calAdmin() && h.only && h.only.length ? ' · only '+_hrEsc(h.only.join(', ')) : '')
          + '</small></span></div>';
      }).join('')
    : '<div class="hr-note">No holidays recorded this month.</div>';

  if(!_calWho) html += _calCallInList();
  if(_calAdmin()) html += _calWho ? _calDaysOffHtml() : _calAdminHtml(map, String(y));
  html += '<div class="hr-note">Pay follows these holidays and days off in any cutoff that is not closed.</div>';
  document.getElementById('cal-body').innerHTML = html;
}

// TEMP cover: admin sees every call-in, a TEMP sees their own
function _calCallInList(){
  const me = String(currentUser.username).toLowerCase();
  const list = (_cal.callIns||[]).filter(function(x){
    return x.date.slice(0,7) === _calMonth && (_calAdmin() || x.temp.toLowerCase() === me);
  }).sort(function(a,b){ return a.date < b.date ? -1 : 1; });
  if(!list.length) return '';
  return '<div class="hr-card-title" style="margin-top:12px">TEMP call-ins</div>'
    + list.map(function(x){
        return '<div class="cal-item"><strong>'+(+x.date.slice(8))+'</strong><span>'+_hrEsc(x.temp)
          + ' covers '+_hrEsc(x.absent)+'</span>'
          + (_calAdmin() ? '<button class="cal-x" data-date="'+x.date+'" data-absent="'+_hrEsc(x.absent)
              + '" onclick="calRemoveCallIn(this)" title="Remove">✕</button>' : '')+'</div>';
      }).join('');
}
function _calCallInForm(){
  const all = (typeof staff !== 'undefined' ? staff : []);
  const opts = function(list){ return list.map(function(x){
    return '<option>'+_hrEsc(x.username)+'</option>'; }).join(''); };
  const temps = all.filter(function(x){ return x.payType === 'temp'; });
  if(!temps.length){
    return '<div class="hr-note">To call in cover, first give a staff account the pay type <strong>TEMP</strong>.</div>';
  }
  return '<div class="cal-form"><strong>Call in a TEMP for this date</strong>'
    + '<select class="epm-select" id="cal-absent"><option value="">Who is absent?</option>'
    + opts(all.filter(function(x){ return x.payType !== 'temp' && x.role !== 'admin'; }))+'</select>'
    + '<select class="epm-select" id="cal-temp">'+opts(temps)+'</select>'
    + '<button class="epm-save" onclick="calSaveCallIn()">📞 Record call-in</button></div>';
}
function calSaveCallIn(){
  const absent = document.getElementById('cal-absent').value;
  if(!absent){ showToast('Pick who is absent','warning'); return; }
  _calSend({ action:'saveCallIn', date:_calPick, absent:absent,
             temp:document.getElementById('cal-temp').value }, 'Call-in recorded ✓');
}
function calRemoveCallIn(btn){
  if(!confirm('Remove this call-in?')) return;
  _calSend({ action:'removeCallIn', date:btn.dataset.date, absent:btn.dataset.absent }, 'Call-in removed');
}

const CAL_COMPANY = 'Company Special Working Holiday';
function _calFor(h, who){
  if(!who || !h.only || !h.only.length) return true;
  return h.only.some(function(n){ return n.toLowerCase() === String(who).toLowerCase(); });
}
function _calOnlyHtml(h){
  const only = (h && h.only) || [];
  const people = (typeof staff !== 'undefined' ? staff : []).filter(function(x){ return x.role !== 'admin'; })
    .map(function(x){ return x.username; }).sort();
  return '<div id="cal-only-box" style="display:'+(h && h.type === CAL_COMPANY ? 'block' : 'none')+'">'
    + '<strong>Who gets this holiday?</strong>'
    + '<div class="cal-only-tools"><button onclick="calOnlyAll(true)">Everyone</button>'
    + '<button onclick="calOnlyAll(false)">Clear</button></div><div class="cal-wks">'
    + people.map(function(n){
        const on = !only.length || _calFor(h, n);
        return '<label><input type="checkbox" class="cal-only" value="'+_hrEsc(n)+'"'+(on?' checked':'')+'>'
          + _hrEsc(n)+'</label>'; }).join('')
    + '</div></div>';
}
function calTypeChange(){
  document.getElementById('cal-only-box').style.display =
    document.getElementById('cal-type').value === CAL_COMPANY ? 'block' : 'none';
}
function calOnlyAll(on){
  document.querySelectorAll('.cal-only').forEach(function(x){ x.checked = on; });
}

function _calWhoHtml(){
  if(!_calAdmin()) return '';
  const names = (typeof staff !== 'undefined' ? staff : []).map(function(x){ return x.username; }).sort();
  return '<select class="epm-select cal-who" onchange="calWho(this.value)">'
    + '<option value="">Holidays and pay rates</option>'
    + names.map(function(n){
        return '<option value="'+_hrEsc(n)+'"'+(n===_calWho?' selected':'')+'>Duty days: '+_hrEsc(n)+'</option>'; }).join('')
    + '</select>';
}
function _calDaysOffHtml(){
  if(!_calDuty) return '';
  const now = _calDuty.weekly.length ? _calDuty.weekly[_calDuty.weekly.length-1].days : [];
  return '<div class="cal-form"><strong>'+_hrEsc(_calWho)+'’s usual days off</strong><div class="cal-wks">'
    + ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(function(d,i){
        return '<label><input type="checkbox" class="cal-wk" value="'+i+'"'
          + (now.indexOf(i)>=0?' checked':'')+'>'+d+'</label>'; }).join('')
    + '</div><button class="epm-save" onclick="calSaveDaysOff()">💾 Save days off</button>'
    + '<div class="hr-note">Applies from the start of the current cutoff. '
    + 'To change just one date, tap it on the calendar.</div></div>';
}

function _calAdminHtml(map, year){
  let html = '';
  if(_calPick){
    const h = map[_calPick];
    html += '<div id="cal-form" class="cal-form"><strong>'
      + (typeof phDate==='function'?phDate(_calPick):_calPick)+'</strong>'
      + '<input class="epm-select" id="cal-name" maxlength="60" placeholder="Holiday name" value="'+_hrEsc(h?h.name:'')+'">'
      + '<select class="epm-select" id="cal-type" onchange="calTypeChange()">'
      + Object.keys(CAL_CLASS).map(function(t){
          return '<option'+(h&&h.type===t?' selected':'')+'>'+t+'</option>'; }).join('')
      + '</select>' + _calOnlyHtml(h)
      + '<div class="epm-btns">'
      + (h ? '<button class="epm-cancel" onclick="calDelete()">Remove</button>' : '')
      + '<button class="epm-save" id="cal-save" onclick="calSave()">💾 Save holiday</button></div></div>'
      + _calCallInForm();
  } else {
    html += '<div class="hr-note">Tap a date to add or change a holiday.</div>';
  }
  if(_cal.presetYears.indexOf(year) >= 0){
    html += '<button class="cal-preset" onclick="calPreset(\''+year+'\')">⬇ Add the official '+year+' holidays</button>';
  }
  html += '<details class="cal-rates"><summary>Pay rates (% of daily rate)</summary>'
    + CAL_RATES.map(function(r){
        return '<label class="cal-rate"><span>'+r[1]+'</span><input type="number" min="0" max="500" id="rate-'+r[0]
          + '" value="'+_cal.rules[r[0]]+'"></label>';
      }).join('')
    + '<label class="cal-rate"><span>Small retail exemption (under 10 workers).<br>'
      + '<small>Leave off unless your accountant says you qualify.</small></span>'
      + '<input type="checkbox" id="rate-exempt"'+(_cal.rules.smallRetailExempt==='YES'?' checked':'')+'></label>'
    + '<label class="cal-rate"><span>Show staff their unpaid extra time</span>'
      + '<input type="checkbox" id="rate-unpaid"'+(_cal.rules.showUnpaidToStaff==='YES'?' checked':'')+'></label>'
    + '<button class="cal-preset" onclick="calSaveRates()">💾 Save pay rates</button></details>';
  return html;
}

async function _calSend(body, done){
  try{
    const r = await api(Object.assign({ role: currentUser.role, by: currentUser.username }, body));
    if(r.status !== 'ok'){ showToast(r.msg || 'Could not save','error',5000); return; }
    showToast(typeof done === 'function' ? done(r) : done, 'success', 3500);
    await _calLoad();
  }catch(e){ showToast('Network error — not saved','error',5000); }
}
async function calSave(){
  const name = document.getElementById('cal-name').value.trim();
  if(!name){ showToast('Name the holiday','warning'); return; }
  const type = document.getElementById('cal-type').value;
  let only = [];
  const boxes = Array.from(document.querySelectorAll('.cal-only'));
  if(type === CAL_COMPANY && boxes.length){
    const picked = boxes.filter(function(x){ return x.checked; }).map(function(x){ return x.value; });
    if(!picked.length){ showToast('Tick at least one person','warning'); return; }
    // All ticked is stored as "everyone", so new hires are included
    if(picked.length < boxes.length) only = picked;
  }
  const date = _calPick;
  await _calSend({ action:'saveHoliday', date:date, name:name, type:type, only:only }, 'Holiday saved ✓');
  // An out-of-date server saves the holiday but drops the names, which would
  // pay everyone. Check what was actually kept and say so loudly.
  const kept = (_cal.holidays.filter(function(h){ return h.date === date; })[0]||{}).only || [];
  if(only.length && kept.length !== only.length){
    alert('Your selection was NOT saved, so this holiday applies to EVERYONE.\n\n'
      + 'The Apps Script is out of date: paste the new alfrisco_apps_script.js and deploy a new version, then save again.');
  }
}
function calDelete(){
  if(!confirm('Remove this holiday?')) return;
  _calSend({ action:'deleteHoliday', date:_calPick }, 'Holiday removed');
}
function calPreset(year){
  _calSend({ action:'loadHolidayPreset', year:year },
    function(r){ return r.added ? r.added+' holidays added ✓' : 'Already all there'; });
}
function calSaveRates(){
  const rules = { smallRetailExempt: document.getElementById('rate-exempt').checked ? 'YES' : 'NO',
                  showUnpaidToStaff: document.getElementById('rate-unpaid').checked ? 'YES' : 'NO' };
  let low = [];
  CAL_RATES.forEach(function(r){
    const raw = document.getElementById('rate-'+r[0]).value;
    rules[r[0]] = raw === '' ? NaN : Number(raw);
    if(rules[r[0]] < _cal.defaults[r[0]]) low.push('• '+r[1]+': '+raw+'% (standard '+_cal.defaults[r[0]]+'%)');
  });
  if(low.length && !confirm('These are BELOW the standard legal rates:\n\n'+low.join('\n')+'\n\nSave anyway?')) return;
  _calSend({ action:'savePayRules', rules:rules }, 'Pay rates saved ✓');
}
