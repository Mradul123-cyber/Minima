import {useState} from 'react';
import type {ActivitySnapshot} from '../core/pilot-activity-bridge';

export function BrowserConnectionActions({snapshot}:{snapshot?:ActivitySnapshot}){
  const [error,setError]=useState('');
  const [opening,setOpening]=useState(false);
  if(!snapshot?.settings.permissions.browser)return null;
  const connection=snapshot?.browserConnection;
  if(!connection)return null;
  const names={chrome:'Chrome',edge:'Edge'};
  return <div className="studio-system-form">
    <div className="studio-controls">
      {(['chrome','edge'] as const).map(browser=>connection[browser]==='connected'
        ? <span key={browser} className="studio-system-pill">{names[browser]} connected</span>
        : connection[browser]==='needs-access'
          ? <button key={browser} type="button" className="mp-chip" disabled={opening} onClick={()=>{
            setError('');setOpening(true);
            void window.minimaAskDot.ActivityRequestTabAccess(browser).catch((error:unknown)=>{
              const message=error instanceof Error?error.message:'';
              setError(message.endsWith('Reload Minima Focus Link to finish this update.')?'Reload Minima Focus Link to finish this update.':'Could not open the permission prompt. Try again with '+names[browser]+' open.');
            }).finally(()=>setOpening(false));
          }}>Allow access in {names[browser]}</button>
          : connection.installable.includes(browser)&&<button key={browser} type="button" className="mp-chip" disabled={opening} onClick={()=>{
            setError('');setOpening(true);
            void window.minimaAskDot.ActivityInstallExtension(browser).catch(()=>setError('Could not open the extension store.')).finally(()=>setOpening(false));
          }}>Add to {names[browser]}</button>)}
    </div>
    {(connection.chrome==='needs-access'||connection.edge==='needs-access')&&connection.chrome!=='connected'&&connection.edge!=='connected'&&
      <p role="status">Waiting for browser approval. Website tracking is not active yet.</p>}
    {connection.chrome==='offline'&&connection.edge==='offline'&&
      <p>{connection.development?'Load Minima Focus Link in Chrome or Edge once. It will connect automatically.':
        connection.installable.length?'Install the extension and approve browser access. Minima connects automatically.':'This build has no browser-store extension configured.'}</p>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

export function PrivateWindowActions({snapshot}:{snapshot?:ActivitySnapshot}){
  const [error,setError]=useState('');
  const [opening,setOpening]=useState(false);
  const connection=snapshot?.browserConnection;
  const granted=connection?.privateBrowsers??[];
  const supported=connection?.privateSetup??[];
  const connected=supported.filter(browser=>connection?.[browser]!=='offline');
  const choices=connected.length?connected:supported;
  const names={chrome:'Chrome',edge:'Edge'};
  return <div className="studio-system-form" aria-label="Private window permission">
    <div className="studio-controls">
      <span className="studio-system-pill" role="status" aria-label="Private window permission status">
        {granted.length?'On in '+granted.map(browser=>names[browser]).join(' and '):'Off'}
      </span>
      {opening&&<span role="status">Opening browser settings…</span>}
      {choices.map(browser=><button key={browser} type="button" className="mp-chip" disabled={opening} onClick={()=>{
        setError('');setOpening(true);
        void window.minimaAskDot.ActivityOpenPrivateSettings(browser).catch((error:unknown)=>{
          const message=error instanceof Error?error.message:'';
          const known=['Open the browser with Minima Focus Link installed first.','Reload Minima Focus Link to finish this update.'];
          setError(known.find(text=>message.endsWith(text))??'Could not confirm that '+names[browser]+' opened. Open Minima Focus Link’s Details page in your browser.');
        }).finally(()=>setOpening(false));
      }}>{granted.includes(browser)?'Manage in ':'Enable in '}{names[browser]}</button>)}
    </div>
    {error&&<p role="alert">{error}</p>}
  </div>;
}
