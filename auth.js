async function loadStaff(){
  try{
    const r=await api({action:'getStaff'});
    if(r.status==='ok'&&Array.isArray(r.staff)&&r.staff.length>0){
      staff=r.staff;
      LS.set('alf_staff_cache',staff);
      return true;
    }
    return false;
  }catch(e){return false;}
}

// ── LOCATION ──
// Staff must have location on to open the app or sign in on any device.
// The server enforces it; admin is exempt so he can never be locked out.
let _loc = null;
function getLocation(){
  return new Promise(function(resolve){
    if(!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      function(p){ resolve(_loc = { lat:p.coords.latitude.toFixed(6), lng:p.coords.longitude.toFixed(6),
                                    accuracy:Math.round(p.coords.accuracy) }); },
      function(){ resolve(_loc = null); },
      { enableHighAccuracy:true, timeout:15000, maximumAge:60000 });
  });
}
function _deviceId(){
  let id = LS.get('alf_device');
  if(!id){
    const what = /Android/i.test(navigator.userAgent) ? 'Android'
               : /iPhone|iPad/i.test(navigator.userAgent) ? 'iPhone' : 'Computer';
    id = what + '-' + Math.random().toString(36).slice(2,10);
    LS.set('alf_device', id);
  }
  return id;
}
const _LOC_HELP = '📍 Location is off. Turn it on, allow it for this site, then try again.';

async function _enter(user, lastScreen){
  currentUser = user;
  setLoginStatus('','');
  await Promise.all([loadStaff(), loadSKUMaster()]);
  startOfflineSync();
  _startActivityWatcher();
  if(user.role === 'driver') showDriver();
  else if(lastScreen && lastScreen !== 'login-screen' && document.getElementById(lastScreen))
    restoreScreen(lastScreen);
  else showApp();
  if(typeof handleDeepLink === 'function') handleDeepLink();
}

// ── INIT ──
async function init(){
  csskus   = LS.get('alf_csskus') || JSON.parse(JSON.stringify(CS_BASE));
  _restoreDistCache();
  accessLog= LS.get('alf_log')    || [];
  LS.set('alf_staff_cache', null);          // older versions kept passwords here

  const btn = document.getElementById('login-btn');
  btn.disabled = true;
  setLoginStatus('📍 Checking location…','loading');
  const loc = await getLocation();
  btn.disabled = false;

  const lastActivity = LS.get('alf_activity') || 0;
  if(lastActivity && Date.now() - lastActivity > _SESSION_TIMEOUT){
    LS.set('alf_session', null); LS.set('alf_token', null); LS.set('alf_activity', null);
  }
  const saved = LS.get('alf_session');
  if(saved && saved.user && LS.get('alf_token')){
    setLoginStatus('Restoring session...','loading');
    const r = await api(Object.assign({ action:'resume' }, loc||{}));
    // With no signal, carry on with the saved profile so field work still records
    const user = r.status==='ok' ? r.user
      : (r.code==='NETWORK' && (loc || saved.user.role==='admin')) ? saved.user : null;
    if(user){ await _enter(user, saved.lastScreen || ''); return; }
    if(r.code==='LOCATION'){ setLoginStatus(_LOC_HELP,'error'); return; }
    LS.set('alf_session', null); LS.set('alf_token', null);
  }
  setLoginStatus(loc ? '' : _LOC_HELP, loc ? '' : 'error');
}

function restoreScreen(screenId){
  // Restore a screen after session restore — minimal re-init
  // avoids full navigation calls that require data already loaded
  switch(screenId){
    case 'home-screen':     showHome();     break;
    case 'app-screen':      showMovement(); break;
    case 'po-screen':       openPO();       break;
    case 'count-screen':
    case 'count-type-screen': openCount(); break;
    case 'transfer-screen': openTransfer(); break;
    case 'pl-screen':       openPL();       break;
    case 'clock-screen':    openClock();    break;
    case 'hr-screen':       openHR();       break;
    case 'hr-admin-screen': openHRAdmin();  break;
    case 'prod-screen':     openProduction(); break;
    case 'driver-screen':   showDriver();   break;
    default:                showHome();     break;
  }
}

function setLoginStatus(msg,type){
  const el=document.getElementById('login-status');
  el.textContent=msg;el.className='login-status'+(type?' '+type:'');
}

// ── AUTH ──
async function doLogin(){
  const u=document.getElementById('login-user').value.trim();
  const p=document.getElementById('login-pass').value;
  if(!u||!p){setLoginStatus('Enter username and password.','error');return;}
  const btn=document.getElementById('login-btn');
  btn.disabled=true;
  setLoginStatus('📍 Checking location…','loading');
  const loc = _loc || await getLocation();
  setLoginStatus('Verifying...','loading');
  const r = await api(Object.assign({ action:'login', username:u, password:p, device:_deviceId() }, loc||{}));
  btn.disabled=false;
  if(r.status!=='ok'){
    setLoginStatus(r.code==='LOCATION' ? _LOC_HELP : (r.msg||'Could not sign in.'), 'error');
    return;
  }
  document.getElementById('login-user').value='';
  document.getElementById('login-pass').value='';
  LS.set('alf_token', r.session);
  LS.set('alf_activity', Date.now());
  // Never store the password on the phone
  LS.set('alf_session',{ username:r.user.username, user:r.user,
    lastScreen: r.user.role==='driver' ? 'driver-screen' : 'home-screen' });
  await _enter(r.user, '');
}

function doLogout(){
  const token = LS.get('alf_token');
  currentUser = null;                       // stops a second sign-out on the reply
  if(token) api({ action:'logout' });
  LS.set('alf_session', null);
  LS.set('alf_token', null);
  const _fd=document.getElementById('fab-dist');
  const _fr=document.getElementById('fab-retail');
  if(_fd)_fd.style.display='none';
  if(_fr)_fr.style.display='none';
  if(document.getElementById('movement-area'))
    document.getElementById('movement-area').style.display='none';
  showScreen('login-screen');
  init();
}

