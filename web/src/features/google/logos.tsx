// Gmail's and Google Calendar's marks, in Google's colours, for their tabs.

export function GmailLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="52 42 88 66" className={className} aria-hidden>
      <path fill="#4285f4" d="M58 108h14V74L52 59v43c0 3.32 2.69 6 6 6" />
      <path fill="#34a853" d="M120 108h14c3.32 0 6-2.69 6-6V59l-20 15" />
      <path fill="#fbbc04" d="M120 48v26l20-15v-8c0-7.42-8.47-11.65-14.4-7.2" />
      <path fill="#ea4335" d="M72 74V48l24 18 24-18v26L96 92" />
      <path fill="#c5221f" d="M52 51v8l20 15V48l-5.6-4.2c-5.94-4.45-14.4-.22-14.4 7.2" />
    </svg>
  )
}

// The calendar's square with today's date in it, as Google's own icon does.
export function CalendarLogo({ className, day = new Date().getDate() }: { className?: string; day?: number }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <path fill="#fff" d="M36 12H12v24h24z" />
      <path fill="#ea4335" d="M36 48l12-12H36z" />
      <path fill="#fbbc04" d="M48 12H36v24h12z" />
      <path fill="#34a853" d="M36 36H12v12h24z" />
      <path fill="#188038" d="M0 36v8c0 2.2 1.8 4 4 4h8V36z" />
      <path fill="#1967d2" d="M48 12V4c0-2.2-1.8-4-4-4h-8v12z" />
      <path fill="#4285f4" d="M36 0H4C1.8 0 0 1.8 0 4v32h12V12h24z" />
      <text x="24" y="31.5" textAnchor="middle" fontFamily="-apple-system, system-ui, sans-serif" fontWeight="700" fontSize={day > 9 ? 14 : 16} fill="#4285f4">{day}</text>
    </svg>
  )
}
