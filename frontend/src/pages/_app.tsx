import type { AppProps } from 'next/app'
import Head from 'next/head'
import { useEffect } from 'react'
import '../index.css'
import '../App.css'

export default function RentFlowNextApp({ Component, pageProps }: AppProps) {
  useEffect(() => {
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js')
  }, [])
  return <><Head><title>RentFlow | Property operations</title><meta name="description" content="Secure property management for landlords, caretakers and tenants." /><meta name="theme-color" content="#182230" /><link rel="manifest" href="/manifest.json" /><link rel="apple-touch-icon" href="/rentflow-logo.png" /></Head><Component {...pageProps} /></>
}
