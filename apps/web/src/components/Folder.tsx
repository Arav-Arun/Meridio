// The two sheets separate as the pointer or a file enters the drop zone.
export function Folder() {
  return (
    <svg className="folder" viewBox="0 0 132 106" aria-hidden="true">
      <defs>
        <linearGradient id="back" x2="0" y2="1">
          <stop stopColor="#469fff"/><stop offset="1" stopColor="#1248c7"/>
        </linearGradient>
        <linearGradient id="front" x2=".15" y2="1">
          <stop stopColor="#80c7ff"/><stop offset=".55" stopColor="#4289ff"/><stop offset="1" stopColor="#2063eb"/>
        </linearGradient>
        <linearGradient id="edge" x2="0" y2="1">
          <stop stopColor="white" stopOpacity=".85"/><stop offset="1" stopColor="#5fa4fa" />
        </linearGradient>
      </defs>
      <path fill="url(#back)" d="M12 29q0-9 9-9h28q5 0 8 4l6 6h48q9 0 9 9v46q0 10-10 10H22q-10 0-10-10z"/>
      <g className="paper left">
        <rect x="32" y="14" width="66" height="70" rx="5" fill="#e6f2ff"/>
        <path d="M41 24h39M41 30h45" stroke="#b0cbee" strokeWidth="2.5" strokeLinecap="round"/>
      </g>
      <g className="paper right">
        <rect x="42" y="11" width="62" height="69" rx="5" fill="#fff" stroke="#d3e5fc"/>
        <path d="M52 22h24M52 29h41M52 36h36" stroke="#ccdff9" strokeWidth="3" strokeLinecap="round"/>
      </g>
      <path d="M7 50q-1-9 8-9h102q9 0 8 9l-5 37q-1 10-11 10H23q-10 0-11-10z" fill="url(#front)" stroke="url(#edge)" strokeWidth="1.5" />
      <path d="M66 80V58m-10 10 10-10 10 10" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}
