"""
CardioLab Clinical Decision Support — FastAPI Backend
Serves the verified Gradient Boosting risk model, plain-language clinical drivers
(powered internally by TreeSHAP), exact metrics.json benchmarks, and offline-safe
clinical guidance. Leaves train.py, metrics.json, and all .joblib files untouched.
"""

from __future__ import annotations

import json
import os
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

CONTINUOUS_FEATURES = ["trestbps", "chol", "thalach", "oldpeak"]
CATEGORICAL_FEATURES = ["fbs", "restecg", "exang", "slope", "ca", "thal"]
NOMINAL_FEATURES = ["cp", "restecg"]

CP_LABELS = {
    1: "Typical angina",
    2: "Atypical angina",
    3: "Non-anginal pain",
    4: "Asymptomatic chest pain",
}
RESTECG_LABELS = {
    0: "Normal resting ECG",
    1: "ST-T wave abnormality",
    2: "Left ventricular hypertrophy",
}
SLOPE_LABELS = {
    1: "Upsloping ST segment",
    2: "Flat ST segment",
    3: "Downsloping ST segment",
}
THAL_LABELS = {
    3: "Normal perfusion",
    6: "Fixed defect",
    7: "Reversible defect",
}

DEMO_PRESETS: List[Dict[str, Any]] = [
    {
        "id": "low_risk",
        "label": "Low-Risk Adult",
        "subtitle": "Active 42F · Normal vitals",
        "values": {
            "age": 42,
            "sex": 0,
            "cp": 2,
            "trestbps": 116,
            "chol": 188,
            "fbs": 0,
            "restecg": 0,
            "thalach": 174,
            "exang": 0,
            "oldpeak": 0.0,
            "slope": 1,
            "ca": 0,
            "thal": 3,
        },
    },
    {
        "id": "borderline",
        "label": "Borderline Metabolic",
        "subtitle": "54M · Elevated BP & lipids",
        "values": {
            "age": 54,
            "sex": 1,
            "cp": 3,
            "trestbps": 142,
            "chol": 258,
            "fbs": 1,
            "restecg": 0,
            "thalach": 144,
            "exang": 0,
            "oldpeak": 1.0,
            "slope": 2,
            "ca": 0,
            "thal": 3,
        },
    },
    {
        "id": "high_risk",
        "label": "High-Risk Angina",
        "subtitle": "63M · Significant ST depression",
        "values": {
            "age": 63,
            "sex": 1,
            "cp": 4,
            "trestbps": 158,
            "chol": 286,
            "fbs": 0,
            "restecg": 2,
            "thalach": 114,
            "exang": 1,
            "oldpeak": 2.6,
            "slope": 2,
            "ca": 2,
            "thal": 7,
        },
    },
    {
        "id": "incomplete_er",
        "label": "Incomplete ER Intake",
        "subtitle": "58M · 5 missing lab fields",
        "values": {
            "age": 58,
            "sex": 1,
            "cp": 4,
            "trestbps": 150,
            "chol": None,
            "fbs": None,
            "restecg": 1,
            "thalach": 122,
            "exang": 1,
            "oldpeak": 1.8,
            "slope": None,
            "ca": None,
            "thal": None,
        },
    },
]

CLINICAL_PARAMETERS: List[Dict[str, Any]] = [
    {"key": "age", "name": "Age", "unit": "yrs", "normal": "20–54 yrs", "description": "Patient age in years; cardiovascular baseline risk rises progressively with age."},
    {"key": "sex", "name": "Biological Sex", "unit": "", "normal": "Cohort coded", "description": "Sex assigned in the clinical record (0 = Female, 1 = Male)."},
    {"key": "cp", "name": "Chest Pain Type", "unit": "grade", "normal": "Grades 1–4", "description": "Symptom presentation from typical angina to asymptomatic ischemia."},
    {"key": "trestbps", "name": "Resting Blood Pressure", "unit": "mm Hg", "normal": "90–120 mm Hg", "description": "Systolic arterial pressure measured at hospital admission."},
    {"key": "chol", "name": "Serum Cholesterol", "unit": "mg/dL", "normal": "< 200 mg/dL", "description": "Total circulating cholesterol measured from fasting serum."},
    {"key": "fbs", "name": "Fasting Blood Sugar", "unit": "flag", "normal": "≤ 120 mg/dL", "description": "Indicates elevated fasting glucose (> 120 mg/dL)."},
    {"key": "restecg", "name": "Resting ECG", "unit": "class", "normal": "Normal", "description": "Baseline electrocardiogram rhythm and ST-T morphology."},
    {"key": "thalach", "name": "Max Heart Rate", "unit": "bpm", "normal": "≥ 85% pred.", "description": "Peak heart rate achieved during exercise stress testing."},
    {"key": "exang", "name": "Exercise Angina", "unit": "flag", "normal": "Absent", "description": "Chest pain triggered directly by physical exertion."},
    {"key": "oldpeak", "name": "ST Depression", "unit": "mm", "normal": "0.0–0.5 mm", "description": "Exercise-induced ST-segment depression relative to rest."},
    {"key": "slope", "name": "ST Segment Slope", "unit": "class", "normal": "Upsloping", "description": "Slope of the peak exercise ST segment on ECG."},
    {"key": "ca", "name": "Major Vessels", "unit": "0–3", "normal": "0 vessels", "description": "Number of major coronary vessels colored by fluoroscopy."},
    {"key": "thal", "name": "Thalassemia Scan", "unit": "class", "normal": "Normal", "description": "Myocardial perfusion defect status on thallium stress test."},
]


def _load_artifacts() -> Dict[str, Any]:
    gb_model = joblib.load(BASE_DIR / "gb.joblib")
    cont_imputer = joblib.load(BASE_DIR / "cont_imputer.joblib")
    cat_imputer = joblib.load(BASE_DIR / "cat_imputer.joblib")
    encoder = joblib.load(BASE_DIR / "encoder.joblib")
    scaler = joblib.load(BASE_DIR / "scaler.joblib")
    feature_names = list(joblib.load(BASE_DIR / "feature_names.joblib"))
    import shap

    # Build TreeExplainer directly from the loaded GB model (avoids pickled numba dependency across OS/cloud hosts)
    explainer = shap.TreeExplainer(gb_model)

    with open(BASE_DIR / "metrics.json", "r", encoding="utf-8") as f:
        metrics = json.load(f)

    df = pd.read_csv(BASE_DIR / "heart_disease_combined.csv").drop_duplicates()
    source_counts: Dict[str, int] = {}
    if "source" in df.columns:
        source_counts = {str(k): int(v) for k, v in df["source"].value_counts().to_dict().items()}
    target_col = "num" if "num" in df.columns else "target"
    y = (df[target_col] > 0).astype(int)

    demographic_defaults = {
        "age": float(np.nanmedian(df["age"])),
        "sex": float(df["sex"].mode().iloc[0]),
        "cp": float(df["cp"].mode().iloc[0]),
    }

    return {
        "gb": gb_model,
        "cont_imputer": cont_imputer,
        "cat_imputer": cat_imputer,
        "encoder": encoder,
        "scaler": scaler,
        "feature_names": feature_names,
        "explainer": explainer,
        "metrics": metrics,
        "demographic_defaults": demographic_defaults,
        "cohort": {
            "total_patients": int(len(df)),
            "positive_count": int(y.sum()),
            "negative_count": int((1 - y).sum()),
            "positive_rate": round(float(y.mean()), 4),
            "hospitals": source_counts,
            "feature_count": 13,
            "age_median": round(float(np.nanmedian(df["age"])), 1),
            "bp_median": round(float(np.nanmedian(df["trestbps"].replace(0, np.nan))), 1),
            "chol_median": round(float(np.nanmedian(df["chol"].replace(0, np.nan))), 1),
            "hr_median": round(float(np.nanmedian(df["thalach"])), 1),
        },
    }


ARTIFACTS = _load_artifacts()

# Configure optional Gemini client strictly from environment (.env), never hardcoded
_GEMINI_CLIENT = None
_GEMINI_TYPES = None
_GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
_GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"]
if _GEMINI_KEY:
    try:
        from google import genai as _google_genai
        from google.genai import types as _google_genai_types

        _GEMINI_CLIENT = _google_genai.Client(api_key=_GEMINI_KEY)
        _GEMINI_TYPES = _google_genai_types
    except Exception:
        _GEMINI_CLIENT = None
        _GEMINI_TYPES = None


def _call_gemini(contents, temperature: float = 0.2, max_tokens: int = 700, json_mode: bool = False) -> Optional[str]:
    if _GEMINI_CLIENT is None or _GEMINI_TYPES is None:
        return None
    config_kwargs: Dict[str, Any] = {
        "temperature": temperature,
        "max_output_tokens": max_tokens,
    }
    if json_mode:
        config_kwargs["response_mime_type"] = "application/json"
    cfg = _GEMINI_TYPES.GenerateContentConfig(**config_kwargs)
    last_err: Optional[Exception] = None
    for model_name in _GEMINI_MODELS:
        try:
            resp = _GEMINI_CLIENT.models.generate_content(
                model=model_name,
                contents=contents,
                config=cfg,
            )
            if resp and resp.text:
                return resp.text.strip()
        except Exception as e:
            last_err = e
            continue
    if last_err is not None:
        raise last_err
    return None

app = FastAPI(
    title="CardioLab Heart Disease Risk API",
    version="1.0.0",
    description="Clinical prototype API powered by the verified Gradient Boosting model.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Security headers middleware
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


# Lightweight in-memory per-IP rate limiter for Gemini endpoints (protects API quota)
_RATE_BUCKETS: Dict[str, deque] = defaultdict(deque)
_AI_RATE_LIMIT = 15  # requests per 60s window per client IP
_AI_RATE_WINDOW = 60.0


def _check_ai_rate_limit(request: Request) -> None:
    forwarded = request.headers.get("x-forwarded-for", "")
    client_ip = (forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown"))
    now = time.monotonic()
    bucket = _RATE_BUCKETS[client_ip]
    while bucket and now - bucket[0] > _AI_RATE_WINDOW:
        bucket.popleft()
    if len(bucket) >= _AI_RATE_LIMIT:
        raise HTTPException(status_code=429, detail="Rate limit reached. Please wait a minute before making another AI request.")
    bucket.append(now)


def _has_valid_magic_bytes(data: bytes, content_type: str) -> bool:
    if content_type == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if content_type == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if content_type == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if content_type == "application/pdf":
        return data.startswith(b"%PDF-")
    return False


class PatientInput(BaseModel):
    age: Optional[float] = Field(None, ge=18, le=100)
    sex: Optional[float] = Field(None, ge=0, le=1)
    cp: Optional[float] = Field(None, ge=1, le=4)
    trestbps: Optional[float] = Field(None, ge=60, le=260)
    chol: Optional[float] = Field(None, ge=80, le=650)
    fbs: Optional[float] = Field(None, ge=0, le=1)
    restecg: Optional[float] = Field(None, ge=0, le=2)
    thalach: Optional[float] = Field(None, ge=50, le=230)
    exang: Optional[float] = Field(None, ge=0, le=1)
    oldpeak: Optional[float] = Field(None, ge=0.0, le=7.0)
    slope: Optional[float] = Field(None, ge=1, le=3)
    ca: Optional[float] = Field(None, ge=0, le=3)
    thal: Optional[float] = Field(None, ge=3, le=7)

    @field_validator("thal")
    @classmethod
    def validate_thal(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and round(v) not in (3, 6, 7):
            raise ValueError("thal must be 3 (normal), 6 (fixed defect), or 7 (reversible defect).")
        return v


def _format_feature_label(feat_name: str, row: pd.Series) -> tuple[str, str]:
    """Converts internal encoded feature names to plain-language clinical labels."""
    if feat_name.startswith("cp_"):
        code = int(float(feat_name.split("_")[1]))
        is_active = float(row.get(feat_name, 0)) >= 0.5
        cp_name = CP_LABELS.get(code, str(code))
        return (cp_name, "Present") if is_active else (f"No {cp_name.lower()}", "Absent")
    if feat_name.startswith("restecg_"):
        code = int(float(feat_name.split("_")[1]))
        is_active = float(row.get(feat_name, 0)) >= 0.5
        ecg_name = RESTECG_LABELS.get(code, feat_name)
        return (ecg_name, "Present") if is_active else (f"No {ecg_name.lower()}", "Absent")

    mapping = {
        "age": ("Age", f"{int(round(float(row['age'])))} yrs"),
        "sex": ("Biological sex", "Male" if float(row["sex"]) >= 0.5 else "Female"),
        "trestbps": ("Resting BP", f"{int(round(float(row['trestbps'])))} mm Hg"),
        "chol": ("Serum cholesterol", f"{int(round(float(row['chol'])))} mg/dL"),
        "fbs": ("Fasting blood sugar", "> 120 mg/dL" if float(row["fbs"]) >= 0.5 else "≤ 120 mg/dL"),
        "thalach": ("Max heart rate", f"{int(round(float(row['thalach'])))} bpm"),
        "exang": ("Exercise angina", "Yes" if float(row["exang"]) >= 0.5 else "No"),
        "oldpeak": ("ST depression", f"{float(row['oldpeak']):.1f} mm"),
        "slope": ("ST segment slope", SLOPE_LABELS.get(int(round(float(row["slope"]))), str(row["slope"]))),
        "ca": ("Major vessels (ca)", f"{int(round(float(row['ca'])))} colored"),
        "thal": ("Thallium scan", THAL_LABELS.get(int(round(float(row["thal"]))), str(row["thal"]))),
    }
    return mapping.get(feat_name, (feat_name, str(row.get(feat_name, ""))))


def _risk_tier(prob: float) -> Dict[str, str]:
    if prob < 0.30:
        return {
            "level": "Low Risk",
            "code": "low",
            "summary": "Clinical profile shows low estimated probability of coronary artery disease.",
        }
    if prob < 0.55:
        return {
            "level": "Moderate Risk",
            "code": "moderate",
            "summary": "Borderline clinical profile. Preventive follow-up and risk factor monitoring are advised.",
        }
    if prob < 0.75:
        return {
            "level": "Elevated Risk",
            "code": "elevated",
            "summary": "Notable clinical risk markers present. Schedule diagnostic cardiology review.",
        }
    return {
        "level": "High Risk",
        "code": "high",
        "summary": "Strong clinical indicators consistent with elevated heart disease likelihood. Prompt specialist evaluation recommended.",
    }


def _offline_guidance(prob: float, drivers: List[Dict[str, Any]], imputed_count: int) -> Dict[str, Any]:
    top_risk = [d["label"] for d in drivers if d["direction"] == "increases"][:2]
    focus_text = ", ".join(top_risk) if top_risk else "your overall cardiovascular profile"

    if prob >= 0.75:
        next_steps = [
            f"Arrange an expedited cardiology consultation focusing on {focus_text}.",
            "Discuss confirmatory testing (12-lead ECG, stress echocardiogram, or CT coronary angiography) with your physician.",
            "Seek immediate emergency care if chest pressure, shortness of breath, or radiating arm/jaw pain develops.",
        ]
    elif prob >= 0.50:
        next_steps = [
            f"Book a primary care or cardiology follow-up to review {focus_text}.",
            "Track resting blood pressure and symptoms over the next 2 weeks before your visit.",
            "Ask whether a formal exercise stress test or updated fasting lipid panel is appropriate.",
        ]
    else:
        next_steps = [
            "Maintain routine annual preventive checkups and blood pressure monitoring.",
            "Continue balanced nutrition, regular aerobic activity (150 min/week), and quality sleep.",
            "Re-evaluate immediately if new exertional discomfort or unusual fatigue occurs.",
        ]

    questions = [
        "Which modifiable risk factor should we target first over the next 90 days?",
        "Do my stress test and resting markers justify any confirmatory imaging?",
    ]
    if imputed_count > 0:
        questions.append(
            f"{imputed_count} clinical parameter(s) were estimated — should we order lab work to replace those?"
        )

    return {
        "source": "clinical-rules",
        "next_steps": next_steps,
        "questions_for_doctor": questions,
    }


def _generate_guidance(prob: float, drivers: List[Dict[str, Any]], imputed_count: int) -> Dict[str, Any]:
    if _GEMINI_CLIENT is None:
        return _offline_guidance(prob, drivers, imputed_count)

    driver_lines = "; ".join(f"{d['label']} ({d['value']}, {d['direction']} risk)" for d in drivers[:4])
    prompt = (
        f"You are a concise, careful clinical decision-support assistant. "
        f"A Gradient Boosting prototype estimates {prob*100:.1f}% heart disease likelihood. "
        f"Top factors: {driver_lines}. Missing fields imputed: {imputed_count}. "
        f"Return valid JSON only with keys 'next_steps' (3 concise strings, under 22 words each) "
        f"and 'questions_for_doctor' (2-3 concise strings). No markdown, no diagnoses."
    )
    try:
        text = _call_gemini(prompt, temperature=0.35, max_tokens=512, json_mode=True)
        if text:
            if text.startswith("```"):
                text = text.strip("`").replace("json", "", 1).strip()
            parsed = json.loads(text)
            if isinstance(parsed.get("next_steps"), list) and isinstance(parsed.get("questions_for_doctor"), list):
                return {
                    "source": "gemini",
                    "next_steps": [str(x) for x in parsed["next_steps"][:3]],
                    "questions_for_doctor": [str(x) for x in parsed["questions_for_doctor"][:3]],
                }
    except Exception:
        pass
    return _offline_guidance(prob, drivers, imputed_count)


def _compute_vital_warnings(raw: Dict[str, Optional[float]]) -> List[str]:
    warnings_list: List[str] = []
    bp = raw.get("trestbps")
    chol = raw.get("chol")
    hr = raw.get("thalach")
    oldpeak = raw.get("oldpeak")

    if bp is not None and bp >= 180:
        warnings_list.append(f"Severely elevated resting BP ({int(bp)} mm Hg) — verify measurement and assess urgently.")
    elif bp is not None and bp < 90:
        warnings_list.append(f"Low resting BP ({int(bp)} mm Hg) — clinically unusual hypotension.")
    if chol is not None and (chol < 120 or chol > 400):
        warnings_list.append(f"Serum cholesterol ({int(chol)} mg/dL) lies outside typical physiological range.")
    if hr is not None and hr < 80:
        warnings_list.append(f"Low peak heart rate ({int(hr)} bpm) — consider chronotropic incompetence or beta-blocker use.")
    if oldpeak is not None and oldpeak >= 2.0:
        warnings_list.append(f"Marked ST depression ({oldpeak:.1f} mm) is a high-priority clinical finding.")
    return warnings_list


@app.get("/api/health")
def health() -> Dict[str, Any]:
    gb_metrics = ARTIFACTS["metrics"]["Gradient Boosting"]
    return {
        "status": "ok",
        "primary_model": "Gradient Boosting",
        "dataset_patients": ARTIFACTS["cohort"]["total_patients"],
        "accuracy": round(gb_metrics["Accuracy"], 4),
        "roc_auc": round(gb_metrics["ROC-AUC"], 4),
        "ece": round(gb_metrics["ECE"], 4),
        "gemini_configured": _GEMINI_CLIENT is not None,
    }


@app.get("/api/meta")
def meta() -> Dict[str, Any]:
    return {
        "cohort": ARTIFACTS["cohort"],
        "parameters": CLINICAL_PARAMETERS,
        "presets": DEMO_PRESETS,
    }


@app.get("/api/benchmarks")
def benchmarks() -> Dict[str, Any]:
    metrics = ARTIFACTS["metrics"]
    return {
        "primary_model": "Gradient Boosting",
        "cohort": ARTIFACTS["cohort"],
        "evaluation": "80/20 stratified hold-out split (184 test patients) · 5-fold StratifiedKFold GridSearchCV",
        "models": metrics,
        "calibration_note": (
            "Expected Calibration Error (ECE, 10 equal-width bins) measures how closely predicted "
            "probabilities match observed outcomes. Lower is better: Gradient Boosting (0.0465) is "
            "substantially better calibrated than SVM (0.0650) and Logistic Regression (0.2288)."
        ),
    }


@app.post("/api/predict")
def predict(patient: PatientInput) -> Dict[str, Any]:
    raw: Dict[str, Optional[float]] = patient.model_dump()
    provided_count = sum(v is not None for v in raw.values())

    if provided_count < 3 or (raw["age"] is None and raw["cp"] is None and raw["trestbps"] is None):
        raise HTTPException(
            status_code=422,
            detail=(
                "Insufficient clinical data. Please provide at least 3 parameters including "
                "one core vital (Age, Chest Pain Type, or Resting Blood Pressure)."
            ),
        )

    df_input = pd.DataFrame([{k: (np.nan if v is None else float(v)) for k, v in raw.items()}])
    df_imputed = df_input.copy()

    # Track exact imputed fields transparently
    imputed_fields: List[Dict[str, Any]] = []
    defaults = ARTIFACTS["demographic_defaults"]
    for col in ("age", "sex", "cp"):
        if pd.isna(df_imputed.loc[0, col]):
            df_imputed.loc[0, col] = defaults[col]
            imputed_fields.append({"field": col, "filled_value": round(float(defaults[col]), 1), "method": "cohort baseline"})

    df_imputed[CONTINUOUS_FEATURES] = ARTIFACTS["cont_imputer"].transform(df_input[CONTINUOUS_FEATURES])
    df_imputed[CATEGORICAL_FEATURES] = ARTIFACTS["cat_imputer"].transform(df_input[CATEGORICAL_FEATURES])

    for col in CONTINUOUS_FEATURES:
        if raw[col] is None:
            imputed_fields.append({"field": col, "filled_value": round(float(df_imputed.loc[0, col]), 1), "method": "median"})
    for col in CATEGORICAL_FEATURES:
        if raw[col] is None:
            imputed_fields.append({"field": col, "filled_value": round(float(df_imputed.loc[0, col]), 1), "method": "mode"})

    # One-hot encode nominal features identically to train.py
    df_nom = df_imputed[NOMINAL_FEATURES].astype(str)
    encoded_cols = ARTIFACTS["encoder"].transform(df_nom)
    encoded_names = ARTIFACTS["encoder"].get_feature_names_out(NOMINAL_FEATURES)
    encoded_df = pd.DataFrame(encoded_cols, columns=encoded_names, index=df_imputed.index)

    df_encoded = pd.concat([df_imputed.drop(columns=NOMINAL_FEATURES), encoded_df], axis=1)
    df_encoded = df_encoded.reindex(columns=ARTIFACTS["feature_names"], fill_value=0)

    # Primary prediction strictly from verified Gradient Boosting model
    gb = ARTIFACTS["gb"]
    prob = float(gb.predict_proba(df_encoded)[0][1])
    pred = int(gb.predict(df_encoded)[0])
    tier = _risk_tier(prob)

    # Extract top 4 plain-English clinical risk factors (powered silently by TreeSHAP)
    shap_vals = ARTIFACTS["explainer"](df_encoded).values[0]
    row = df_encoded.iloc[0]
    ranked = sorted(
        zip(ARTIFACTS["feature_names"], shap_vals),
        key=lambda item: abs(float(item[1])),
        reverse=True,
    )
    drivers: List[Dict[str, Any]] = []
    max_abs = max((abs(float(v)) for _, v in ranked[:4]), default=1.0) or 1.0
    for feat_name, impact in ranked[:4]:
        impact_f = float(impact)
        label, display_val = _format_feature_label(feat_name, row)
        drivers.append(
            {
                "label": label,
                "value": display_val,
                "direction": "increases" if impact_f >= 0 else "reduces",
                "strength": round(min(abs(impact_f) / max_abs, 1.0), 3),
                "impact_level": (
                    "High" if abs(impact_f) / max_abs >= 0.65 else "Moderate" if abs(impact_f) / max_abs >= 0.35 else "Low"
                ),
            }
        )

    # Derived informational hemodynamic vitals (do NOT alter model input)
    age_val = float(df_imputed.loc[0, "age"])
    bp_val = float(df_imputed.loc[0, "trestbps"])
    hr_val = float(df_imputed.loc[0, "thalach"])
    pred_max_hr = max(220.0 - age_val, 100.0)
    derived_vitals = {
        "predicted_max_hr": round(pred_max_hr),
        "hr_achieved_pct": round((hr_val / pred_max_hr) * 100, 1),
        "rate_pressure_product": int(round(bp_val * hr_val)),
    }

    gb_metrics = ARTIFACTS["metrics"]["Gradient Boosting"]
    guidance = _generate_guidance(prob, drivers, len(imputed_fields))

    return {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "model": "Gradient Boosting",
        "model_metrics": {
            "accuracy": round(gb_metrics["Accuracy"], 4),
            "roc_auc": round(gb_metrics["ROC-AUC"], 4),
            "ece": round(gb_metrics["ECE"], 4),
        },
        "probability": round(prob, 4),
        "risk_percent": round(prob * 100, 1),
        "prediction": pred,
        "verdict": "Elevated Heart Disease Risk" if pred == 1 else "Low Heart Disease Risk",
        "confidence_percent": round((prob if pred == 1 else 1.0 - prob) * 100, 1),
        "risk_tier": tier,
        "risk_drivers": drivers,
        "derived_vitals": derived_vitals,
        "completeness": {
            "provided": provided_count,
            "total": 13,
            "imputed_count": len(imputed_fields),
            "imputed_fields": imputed_fields,
        },
        "warnings": _compute_vital_warnings(raw),
        "guidance": guidance,
    }


_FIELD_BOUNDS: Dict[str, tuple[float, float]] = {
    "age": (18, 100),
    "sex": (0, 1),
    "cp": (1, 4),
    "trestbps": (60, 260),
    "chol": (80, 650),
    "fbs": (0, 1),
    "restecg": (0, 2),
    "thalach": (50, 230),
    "exang": (0, 1),
    "oldpeak": (0.0, 7.0),
    "slope": (1, 3),
    "ca": (0, 3),
    "thal": (3, 7),
}
_INT_FIELDS = {"age", "sex", "cp", "trestbps", "chol", "fbs", "restecg", "thalach", "exang", "slope", "ca", "thal"}
_ALLOWED_MIME = {"image/png", "image/jpeg", "image/jpg", "image/webp", "application/pdf"}
_MAX_UPLOAD_BYTES = 8 * 1024 * 1024


@app.post("/api/extract-report")
async def extract_report(request: Request, file: UploadFile = File(...)) -> Dict[str, Any]:
    """G1: Extract available cardiac/lab values from an uploaded image or PDF using Gemini Vision."""
    _check_ai_rate_limit(request)
    if _GEMINI_CLIENT is None or _GEMINI_TYPES is None:
        raise HTTPException(
            status_code=503,
            detail="Document extraction service is not configured. Please check server environment settings.",
        )

    content_type = (file.content_type or "").lower().strip()
    if content_type == "image/jpg":
        content_type = "image/jpeg"
    if content_type not in _ALLOWED_MIME:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{content_type or 'unknown'}'. Upload a PNG, JPG, WEBP, or PDF lab report.",
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(data) > _MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File too large. Maximum supported size is 8 MB.")
    if not _has_valid_magic_bytes(data, content_type):
        raise HTTPException(status_code=400, detail="File content does not match its declared PNG/JPG/WEBP/PDF type.")

    prompt = """You are a careful medical document extraction engine.
Read this lab report, ECG summary, or clinical intake document and extract ONLY values explicitly written in the document.
NEVER guess, estimate, or invent missing values — return null for any field not clearly stated.

Return strict JSON with this exact schema:
{
  "age": number or null (years, 18-100),
  "sex": 0 (female) or 1 (male) or null,
  "cp": 1 (typical angina) | 2 (atypical angina) | 3 (non-anginal pain) | 4 (asymptomatic) | null,
  "trestbps": number or null (resting systolic BP in mm Hg; if written as 138/86, extract 138),
  "chol": number or null (total serum cholesterol in mg/dL; if given in mmol/L, multiply by 38.67),
  "fbs": 1 if fasting blood sugar > 120 mg/dL, 0 if fasting blood sugar <= 120 mg/dL, or null,
  "restecg": 0 (normal) | 1 (ST-T wave abnormality) | 2 (left ventricular hypertrophy) | null,
  "thalach": number or null (max heart rate achieved during exercise/stress test in bpm),
  "exang": 1 (yes) or 0 (no) or null (exercise-induced angina),
  "oldpeak": number or null (ST depression induced by exercise in mm),
  "slope": 1 (upsloping) | 2 (flat) | 3 (downsloping) | null,
  "ca": 0 | 1 | 2 | 3 | null (major vessels colored by fluoroscopy),
  "thal": 3 (normal) | 6 (fixed defect) | 7 (reversible defect) | null,
  "notes": "one concise sentence summarizing what document type was read and any unit conversion performed"
}"""

    try:
        file_part = _GEMINI_TYPES.Part.from_bytes(data=data, mime_type=content_type)
        raw_text = _call_gemini([file_part, prompt], temperature=0.0, max_tokens=600, json_mode=True)
    except Exception as e:
        err_msg = str(e)
        if _GEMINI_KEY and _GEMINI_KEY in err_msg:
            err_msg = err_msg.replace(_GEMINI_KEY, "[REDACTED]")
        raise HTTPException(status_code=502, detail=f"Document extraction failed: {err_msg[:220]}")

    if not raw_text:
        raise HTTPException(status_code=502, detail="Document extraction returned an empty response.")

    try:
        if raw_text.startswith("```"):
            raw_text = raw_text.strip("`").replace("json", "", 1).strip()
        parsed = json.loads(raw_text)
    except Exception:
        raise HTTPException(status_code=502, detail="Could not parse structured clinical fields from the AI response.")

    extracted: Dict[str, Optional[float]] = {}
    found_labels: List[Dict[str, Any]] = []
    for key, (lo, hi) in _FIELD_BOUNDS.items():
        val = parsed.get(key)
        if val is None or isinstance(val, bool):
            extracted[key] = None
            continue
        try:
            num = float(val)
        except (TypeError, ValueError):
            extracted[key] = None
            continue
        if num < lo or num > hi:
            extracted[key] = None
            continue
        if key == "thal" and round(num) not in (3, 6, 7):
            extracted[key] = None
            continue
        clean = round(num) if key in _INT_FIELDS else round(num, 1)
        extracted[key] = clean
        found_labels.append({"field": key, "value": clean})

    return {
        "source": "gemini-vision",
        "filename": file.filename or "uploaded-report",
        "fields_found": len(found_labels),
        "found": found_labels,
        "extracted": extracted,
        "notes": str(parsed.get("notes") or "Review extracted values carefully before generating the risk score."),
    }


class ChatMessage(BaseModel):
    role: str = Field(..., pattern="^(user|assistant)$")
    content: str = Field(..., min_length=1, max_length=1200)


class AskRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=500)
    risk_percent: float = Field(..., ge=0, le=100)
    risk_tier: str = Field(..., min_length=1, max_length=60)
    risk_drivers: List[Dict[str, Any]] = Field(default_factory=list)
    derived_vitals: Dict[str, Any] = Field(default_factory=dict)
    imputed_count: int = Field(0, ge=0, le=13)
    patient_values: Dict[str, Optional[float]] = Field(default_factory=dict)
    history: List[ChatMessage] = Field(default_factory=list)


@app.post("/api/ask")
def ask_about_result(request: Request, req: AskRequest) -> Dict[str, Any]:
    """G2: Grounded Q&A strictly anchored to the current patient's GB risk output."""
    _check_ai_rate_limit(request)
    if _GEMINI_CLIENT is None:
        return {
            "source": "offline",
            "answer": (
                "The live clinical assistant is currently unavailable. "
                "Based on this assessment, focus on your top clinical drivers above "
                "and review them with a qualified physician."
            ),
        }

    driver_summary = "; ".join(
        f"{d.get('label', 'Factor')} = {d.get('value', '')} ({d.get('direction', '')} risk)"
        for d in req.risk_drivers[:4]
    ) or "None listed"

    vitals_summary = ", ".join(
        f"{k}={v}" for k, v in req.patient_values.items() if v is not None
    ) or "Minimal vitals provided"

    history_text = "\n".join(
        f"{'User' if m.role == 'user' else 'Assistant'}: {m.content}"
        for m in req.history[-6:]
    )

    system_prompt = (
        "You are CardioLab Assistant, a warm, calm, plain-language clinical explainer.\n"
        "Conversation rules:\n"
        "- If the user only sends a greeting or small talk (e.g. 'hi', 'hello', 'hey', 'thanks', 'ok', 'bye'), "
        "reply naturally in ONE short sentence (for greetings, offer briefly to explain their result or markers). "
        "Do NOT dump their risk score, vitals, drivers, or emergency warnings for a greeting.\n"
        "- For a specific question (e.g. about one marker or term), answer ONLY what was asked in 2-4 concise sentences. "
        "Do not repeat the entire patient profile unless asked.\n"
        "- Only give the full risk breakdown when the user explicitly asks why their risk is a given percentage or asks for a summary.\n"
        "- Keep replies grounded in the patient context below, plain English, under 90 words, and free of ML jargon (never mention SHAP, log-odds, or tree splits).\n"
        "- Clinical accuracy: NEVER claim an elevated clinical value (such as cholesterol >= 240 mg/dL or resting BP >= 140 mm Hg) "
        "is healthy or 'protects' the patient, even if the model nudged risk slightly downward relative to severe cases. "
        "If such a value appears, note neutrally that the value itself is still elevated clinically.\n"
        "- Do NOT diagnose disease, prescribe medications, or suggest dosages.\n"
        "- Only add a physician/emergency reminder when the user asks for medical decisions, treatment advice, or mentions symptoms.\n\n"
        f"CURRENT PATIENT CONTEXT (reference ONLY when relevant to the user's message):\n"
        f"- Estimated Likelihood: {req.risk_percent:.1f}% ({req.risk_tier})\n"
        f"- Top 4 Model Drivers: {driver_summary}\n"
        f"- Entered Vitals: {vitals_summary}\n"
        f"- Imputed Missing Fields: {req.imputed_count}\n"
    )
    if history_text:
        system_prompt += f"\nRECENT CONVERSATION:\n{history_text}\n"
    system_prompt += f"\nUSER QUESTION: {req.question.strip()}\n\nANSWER:"

    try:
        answer = _call_gemini(system_prompt, temperature=0.35, max_tokens=260, json_mode=False)
    except Exception as e:
        err_msg = str(e)
        if _GEMINI_KEY and _GEMINI_KEY in err_msg:
            err_msg = err_msg.replace(_GEMINI_KEY, "[REDACTED]")
        raise HTTPException(status_code=502, detail=f"Assistant unavailable: {err_msg[:200]}")

    if not answer:
        raise HTTPException(status_code=502, detail="Assistant returned an empty response.")

    return {"source": "gemini", "answer": answer.strip()}


# Serve built React frontend in production if present (with strict path-traversal protection)
FRONTEND_DIST = (BASE_DIR / "frontend" / "dist").resolve()
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        if full_path:
            try:
                candidate = (FRONTEND_DIST / full_path).resolve()
                if candidate.is_relative_to(FRONTEND_DIST) and candidate.is_file():
                    return FileResponse(str(candidate))
            except (ValueError, OSError):
                pass
        return FileResponse(str(FRONTEND_DIST / "index.html"))
