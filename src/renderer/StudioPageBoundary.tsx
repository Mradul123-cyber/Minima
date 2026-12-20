import { Component } from 'react';
import type { ReactNode } from 'react';

// Keep the settings navigation and the board alive if a single settings panel fails.
export default class StudioPageBoundary extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false};

  static getDerivedStateFromError(){return {failed:true};}

  render(){
    if(!this.state.failed)return this.props.children;
    return <section className="studio-note" aria-label="Settings page unavailable">
      <p role="alert">This settings page couldn’t open. Your data hasn’t changed.</p>
      <div className="studio-controls">
        <button type="button" className="mp-chip" onClick={()=>this.setState({failed:false})}>Try again</button>
      </div>
      <p>If it happens again, quit Minima from the system tray and reopen Minima Private Board.</p>
    </section>;
  }
}
