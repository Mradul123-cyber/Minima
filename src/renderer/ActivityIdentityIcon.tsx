import { AppWindow } from 'lucide-react';
import {
  siAnki, siBrave, siDiscord, siElectron, siFirefox, siGithub, siGmail, siGoogle, siGooglechrome, siGoogleclassroom,
  siGoogledocs, siGoogledrive, siGooglemeet, siInstagram, siKhanacademy, siNetflix, siObsstudio, siReddit,
  siSpotify, siSteam, siTelegram, siVlcmediaplayer, siWhatsapp, siWikipedia, siYoutube, siZoom,
  siCrunchyroll, siEpicgames, siFacebook, siKick, siRoblox, siSnapchat, siThreads, siTwitch, siX,
} from 'simple-icons';
import { activityPng } from '../core/activity-identity';
import { MinimaMark } from './MinimaMark';

// Only bundle known marks, never load third-party icons based on a student's history.
const marks = {
  anki:siAnki, brave:siBrave, chrome:siGooglechrome, classroom:siGoogleclassroom, discord:siDiscord, docs:siGoogledocs,
  drive:siGoogledrive, electron:siElectron, firefox:siFirefox, github:siGithub, gmail:siGmail, google:siGoogle,
  instagram:siInstagram, khan:siKhanacademy, meet:siGooglemeet, netflix:siNetflix, obs:siObsstudio, reddit:siReddit,
  spotify:siSpotify, steam:siSteam, telegram:siTelegram, vlc:siVlcmediaplayer, whatsapp:siWhatsapp, wikipedia:siWikipedia,
  youtube:siYoutube, zoom:siZoom, crunchyroll:siCrunchyroll, 'epic-games':siEpicgames, facebook:siFacebook,
  kick:siKick, roblox:siRoblox, snapchat:siSnapchat, threads:siThreads, twitch:siTwitch, 'x-social':siX,
};

export default function ActivityIdentityIcon({icon,png,resource,initials}:{icon?:string;png?:unknown;resource?:string;initials?:string}){
  const native=activityPng(png);
  const mark=icon&&Object.hasOwn(marks,icon)?marks[icon as keyof typeof marks]:undefined;
  return <span aria-hidden="true" className="activity-identity-icon"
    data-icon={icon==='minima'?'minima':native?'native':mark?icon:'placeholder'}>
    {icon==='minima'?<MinimaMark/>
    :native&&resource==='searchhost.exe'?<span className="activity-icon-mask" style={{maskImage:'url('+native+')'}}/>
    :native?<img src={native} alt="" draggable={false}/>:mark?
      <svg viewBox="0 0 24 24"><path d={mark.path} fill={mark.hex==='000000'?'currentColor':'#'+mark.hex}/></svg>:initials?<span className="activity-site-monogram">{initials}</span>:<AppWindow/>}
  </span>;
}