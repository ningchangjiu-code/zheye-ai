export interface LogoProps { className?: string }
export function LogoMark({className="h-8 w-8"}:LogoProps){
  return <svg viewBox="0 0 36 36" className={className} aria-hidden="true">
    <path fill="currentColor" d="M2 6l14 5.8v20L2 26zM19 11.8L33 6v20l-14 5.8z"/>
    <path fill="#cc6745" d="M9 1.5 26 5l-8.5 4z"/>
    <path fill="none" stroke="white" opacity=".7" d="M6 13l6 2.5M6 17l6 2.5M23 15.5l6-2.5"/>
  </svg>
}
export function Logo({className="h-7 w-auto"}:LogoProps){
  return <span className={'fy-logo '+className}><LogoMark className="fy-mark"/>折页</span>
}
