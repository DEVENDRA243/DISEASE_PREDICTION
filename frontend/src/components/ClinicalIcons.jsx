export function ClinicalIcon({ name, size = 24, className = "" }) {
  const props = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    className,
    "aria-hidden": true,
  };

  switch (name) {
    case "age":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5v4.8l3.2 1.8" />
        </svg>
      );
    case "sex":
      return (
        <svg {...props}>
          <circle cx="9.5" cy="11.5" r="4.5" />
          <path d="M12.8 8.2L19 2M15 2h4v4M9.5 16v5M7 19h5" />
        </svg>
      );
    case "cp":
      return (
        <svg {...props}>
          <path
            d="M12 20s-7.5-4.6-7.5-10A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 7.5 3c0 5.4-7.5 10-7.5 10z"
            stroke="#e90035"
          />
          <path d="M8.2 12h2l1.1-2 1.4 4 1.1-2h2" />
        </svg>
      );
    case "trestbps":
      return (
        <svg {...props}>
          <path d="M12 3.5C8 8.5 5.5 11.8 5.5 15a6.5 6.5 0 0 0 13 0c0-3.2-2.5-6.5-6.5-11.5z" />
          <path d="M9.5 15.5a2.8 2.8 0 0 0 2.5 2" stroke="#e90035" />
        </svg>
      );
    case "chol":
      return (
        <svg {...props}>
          <polygon points="12,3 19,7.5 19,16.5 12,21 5,16.5 5,7.5" />
          <circle cx="12" cy="12" r="3" stroke="#e90035" />
        </svg>
      );
    case "fbs":
      return (
        <svg {...props}>
          <rect x="6" y="3" width="12" height="18" rx="3" />
          <path d="M9 8h6M9 12h6M9 16h3" />
          <circle cx="15" cy="16" r="1" fill="#e90035" stroke="none" />
        </svg>
      );
    case "restecg":
      return (
        <svg {...props}>
          <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
          <path d="M5 12h3l1.6-3.8 2.6 7.6 1.8-3.8H19" stroke="#e90035" />
        </svg>
      );
    case "thalach":
      return (
        <svg {...props}>
          <path d="M3 12h4l2-6 3.5 12 2.5-6H21" stroke="#e90035" />
        </svg>
      );
    case "exang":
      return (
        <svg {...props}>
          <circle cx="14" cy="4.5" r="2" />
          <path d="M7 20l3-5 3 2 2 3M10 15l1.5-5 4 2 2.5-1M8 10l3.5 0" />
        </svg>
      );
    case "oldpeak":
      return (
        <svg {...props}>
          <path d="M3 19h18M4 7h4l3 7h4l4-4" />
          <path d="M11 14v5" stroke="#e90035" strokeDasharray="2 2" />
        </svg>
      );
    case "slope":
      return (
        <svg {...props}>
          <path d="M3 18h18M4 15l6-3 5-5 5-2" stroke="#e90035" />
          <circle cx="15" cy="7" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case "ca":
      return (
        <svg {...props}>
          <path d="M12 3v7M12 10L6 15v6M12 10l6 5v6M12 10l-2 11" />
          <circle cx="12" cy="10" r="1.6" fill="#e90035" stroke="none" />
        </svg>
      );
    case "thal":
    default:
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5v17M3.5 12h17" opacity="0.35" />
          <circle cx="12" cy="12" r="4" stroke="#e90035" />
        </svg>
      );
  }
}
