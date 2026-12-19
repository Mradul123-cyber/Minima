const params=new URL(location.href).searchParams;
const id=params.get('request');
const allow=document.getElementById('allow');
const cancel=document.getElementById('cancel');
const status=document.getElementById('status');
const valid=typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
let ready=false,finishing=false;
async function finish(){
  ready=false;allow.disabled=true;cancel.disabled=true;
  if(valid){
    try{await chrome.runtime.sendMessage({type:'minima-tab-access-finished',id});}catch{/* Tab may already have closed. */}
  }
  window.close();
}
allow.onclick=async event=>{
  if(!event.isTrusted||!ready||finishing)return;
  finishing=true;allow.disabled=true;cancel.disabled=true;
  try{
    // This must run directly inside the student's click to show the browser prompt.
    await chrome.permissions.request({permissions:['tabs']});
    await finish();
  }catch{
    finishing=false;allow.disabled=false;cancel.disabled=false;
    status.textContent='Could not request tab access. Try again or cancel.';
  }
};
cancel.onclick=event=>{if(event.isTrusted&&!finishing)void finish();};
void (async()=>{
  if(valid){
    try{
      const request=await chrome.runtime.sendMessage({type:'minima-tab-access-status',id});
      if(request?.ok===true){
        ready=true;allow.disabled=false;status.textContent='Your browser will ask you to confirm.';return;
      }
    }catch{/* Expired or closed desktop session. */}
  }
  status.textContent='This request has expired. Start it again in Minima Desktop.';
})();
