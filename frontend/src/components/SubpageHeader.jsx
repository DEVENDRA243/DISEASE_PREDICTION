import { LOGO_PATHS } from "../lib/settings";

const SUB_NAV = [
  { label: "Home", path: "/" },
  { label: "Assess", path: "/assess" },
  { label: "Benchmarks", path: "/benchmarks" },
];

export default function SubpageHeader({ route, navigate, health }) {
  const aucStr = health ? health.roc_auc.toFixed(3) : "0.932";
  const eceStr = health ? health.ece.toFixed(4) : "0.0465";

  return (
    <header className="sub-header no-print">
      <div className="sub-header-inner">
        <a
          href="/"
          className="sub-brand"
          aria-label="CardioLab — Home"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
          }}
        >
          <svg
            width="28"
            height="28"
            viewBox="0 0 40 40"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
            style={{ filter: "brightness(0)" }}
          >
            {LOGO_PATHS.map((d, i) => (
              <path key={i} d={d} fill="#ffffff" />
            ))}
          </svg>
          <span className="sub-brand-name">CardioLab</span>
        </a>

        <nav className="sub-nav" aria-label="Primary navigation">
          {SUB_NAV.map((item) => {
            const active = route === item.path;
            return (
              <a
                key={item.path}
                href={item.path}
                className={`sub-nav-link${active ? " is-current" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(item.path);
                }}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        <div className="sub-status">
          <span className="status-dot" aria-hidden="true" />
          <span>GB · AUC {aucStr} · ECE {eceStr}</span>
        </div>
      </div>
    </header>
  );
}
