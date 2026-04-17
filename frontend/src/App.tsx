import './App.css'
import badge from './assets/rentflow-badge.svg'

const modules = [
  'Landlord signup and 30-day trial',
  'Properties and units',
  'Tenants and caretakers',
  'Rent and water billing',
  'Receipts and reporting',
  'Subscription control after trial'
]

function App() {
  return (
    <div className="app-shell">
      <header className="hero-panel">
        <div className="hero-copy">
          <span className="eyebrow">RentFlow • MVP foundation</span>
          <h1>Smart property, rent, and utility management for modern landlords</h1>
          <p>
            A clean starting point for the landlord portal, trial access control, tenant records,
            caretaker workflows, monthly rent billing, water meter readings, and receipts.
          </p>
          <div className="hero-actions">
            <a href="http://localhost:5100/api/health" target="_blank" rel="noreferrer">View API status</a>
            <span className="status-pill">30-day trial ready for implementation</span>
          </div>
        </div>
        <div className="hero-brand">
          <img src={badge} alt="RentFlow logo" className="brand-mark" />
        </div>
      </header>

      <main className="content-grid">
        <section className="card wide-card">
          <h2>Planned modules</h2>
          <div className="module-grid">
            {modules.map((module) => (
              <div key={module} className="module-item">{module}</div>
            ))}
          </div>
        </section>

        <section className="card">
          <h2>Branch workflow</h2>
          <ul>
            <li>Main project foundation</li>
            <li>Auth and trial branch</li>
            <li>Properties and units branch</li>
            <li>Tenant and caretaker branch</li>
            <li>Billing and receipts branch</li>
          </ul>
        </section>

        <section className="card">
          <h2>Next build target</h2>
          <p>
            The next feature to implement is the landlord signup flow with a trial countdown and
            account activation checks after 30 days.
          </p>
        </section>
      </main>
    </div>
  )
}

export default App
