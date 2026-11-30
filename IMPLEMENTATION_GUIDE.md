# Scanom — Complete Technical Implementation Guide (For Chapter 3 Revision & AI Context)

> **Purpose of this document:** This file is the single source of truth for **how Scanom is actually implemented in code**, cross-checked against the thesis manuscript (*Scanom: A Mobile-based Plant Disease Detection and Spatial Risk Forecasting System*, USPF BSCS 2026). When this repository is cloned onto a MacBook or another machine, any developer or AI assistant can read this file + the tracked logs in `Ubuntu Train logs/` to write an exhaustive, accurate **Chapter 3 (Methodology & Implementation)** with exact parameters, equations, file paths, and evidence.

---

## 1. End-to-End System Architecture (Three-Tier)

Scanom uses a **Three-Tier Architecture**:
1. **Presentation Layer (`scanom-app/`):** React Native + TypeScript on **Expo SDK 58** (iOS-first via Expo Go & EAS Update). Handles camera capture, center-square cropping, `224x224` Base64 JPEG resizing, device GPS (`expo-location`), in-app Location Sharing privacy controls (`AsyncStorage`), interactive maps (`react-native-maps`), secure JWT storage (`expo-secure-store`), and local push alerts (`expo-notifications`).
2. **Application Layer (`scanom-backend/`):** Python **FastAPI** asynchronous REST server deployed on **Railway** (`Procfile` + `uvicorn`). Handles Supabase JWT verification, IP rate limiting (`slowapi`), SHA-256 duplicate image hashing, EfficientNetV2B0 inference (`ai-edge-litert` / `tensorflow`), Open-Meteo weather fetching, 15-rule Mamdani Fuzzy Logic (`scikit-fuzzy`), and Google Gemini 2.5 Flash advisory generation (`google-genai`).
3. **Database Layer (Supabase Cloud):** Managed **PostgreSQL** with **PostGIS** (`SRID 4326`, WGS 84), **Supabase Auth** (JWT signing/verification), and custom PostGIS RPC `get_nearby_detections(user_lat, user_lng, radius_m)` using `ST_DWithin`.

---

## 2. Machine Learning Implementation (Dataset, Training, Epochs & TFLite Export)

All offline training scripts live in `ml/` (never imported at runtime by the mobile app or FastAPI backend). Complete terminal logs of all 4 training rounds and TFLite export are tracked in `Ubuntu Train logs/`.

### 2.1 Dataset Acquisition, Merging & 70/15/15 Stratified Split (`ml/merge_datasets.py`, `ml/split_dataset.py`)
- **Supported Crops & 10 Classes:**
  - **Banana (4 classes):** `banana_cordana`, `banana_healthy`, `banana_panama_wilt`, `banana_sigatoka` (Black & Yellow Sigatoka merged as sister *Mycosphaerella* diseases).
  - **Tomato (6 classes):** `tomato_bacterial_spot`, `tomato_early_blight`, `tomato_healthy`, `tomato_late_blight`, `tomato_leaf_mold`, `tomato_powdery_mildew`.
- **Sources Merged:**
  - 5 Banana datasets (flat folders, pre-split folders, Roboflow `_classes.csv` parser for `banana_cordana` in Dataset 4, and original + augmented images from Dataset 5 to boost minority classes).
  - Tomato Dataset 1 (train + valid merged; non-target classes like Septoria, Spider Mites, Target Spot, Mosaic, and Yellow Curl excluded).
  - Manual field shots (`manual_shots/`) for real-world lighting diversity (`tomato_healthy`, `tomato_early_blight`, `tomato_leaf_mold`).
- **UUID Renaming & Clean-Slate Split:** `merge_datasets.py` assigns a random UUID filename to every image to avoid filename collisions, then `split_dataset.py` shuffles each class independently with **`random.seed(42)`** and splits strictly **70% Train / 15% Validation / 15% Test**:
  - **Final Round 4 Dataset Total:** **`73,848` images**
    - **Train (70%):** `51,685` images (`3,231` batches of `16`)
    - **Validation (15%):** `11,058` images
    - **Test (15%):** `11,105` images (`695` batches of `16`, completely held out until final evaluation)

### 2.2 Training Hardware, Environment & Hyperparameters (`ml/train.py`, `Ubuntu Train logs/Ubuntu Training (Round 4).txt`)
- **Hardware & Runtime:** WSL2 Ubuntu on NVIDIA GeForce **RTX 4060 Laptop GPU** (`5,561 MB` allocated VRAM, Compute Capability `8.9`, CUDA + cuDNN `92000`, `tf.config.experimental.set_memory_growth(gpu, True)`).
- **Mixed Precision:** `tf.keras.mixed_precision.set_global_policy('mixed_float16')` (float16 activations to halve VRAM usage, float32 weights, and explicit `dtype="float32"` on the final Softmax output layer for numerical stability).
- **Input Size & Batch Size:** `IMG_SIZE = (224, 224)`, `BATCH_SIZE = 16` (batch size 32 caused OOM on 8GB VRAM).
- **Data Pipeline Optimization:** Training dataset cached to Linux `/tmp/scanom_train_cache` after Epoch 1 with `tf.data.AUTOTUNE` parallel mapping and prefetching.
- **On-the-Fly Data Augmentation (Training Set Only):**
  - `RandomFlip("horizontal_and_vertical")`
  - `RandomRotation(0.2)`
  - `RandomZoom(0.15)`
  - `RandomBrightness(0.15)`
  - `RandomContrast(0.15)`
- **Loss Function & Optimizer:**
  - Optimizer: **Adam**
  - Loss: **`CategoricalCrossentropy(label_smoothing=0.1)`** (label smoothing prevents overconfident logits and improves generalization).
- **Capped Balanced Class Weights (`MAX_CLASS_WEIGHT = 3.0`):**
  - Computed via `sklearn.utils.class_weight.compute_class_weight('balanced')` and capped at `3.0` because uncapped `6.3x` weighting in earlier rounds caused severe over-recall (`0.30` precision) on `banana_panama_wilt`:
    - `banana_cordana`: `2.3995` | `banana_healthy`: `1.6455` | `banana_panama_wilt`: `3.0000` | `banana_sigatoka`: `1.2566`
    - `tomato_bacterial_spot`: `0.6919` | `tomato_early_blight`: `0.7473` | `tomato_healthy`: `0.6183` | `tomato_late_blight`: `0.6304` | `tomato_leaf_mold`: `0.6547` | `tomato_powdery_mildew`: `1.9600`

### 2.3 Model Architecture & Two-Phase Transfer Learning
- **Backbone:** `tf.keras.applications.EfficientNetV2B0(weights="imagenet", include_top=False, include_preprocessing=True, input_shape=(224, 224, 3))` (`270` total layers in base model; internal preprocessing handles `[0, 255]` pixel normalization automatically).
- **Custom Classification Head:**
  1. `GlobalAveragePooling2D()`
  2. `Dropout(0.3)`
  3. `Dense(256, activation="relu")`
  4. `BatchNormalization()`
  5. `Dropout(0.4)`
  6. `Dense(10, activation="softmax", dtype="float32")`
- **Callbacks:**
  - `EarlyStopping(monitor="val_accuracy", patience=10, restore_best_weights=True)`
  - `ReduceLROnPlateau(monitor="val_loss", factor=0.5, patience=4, min_lr=1e-7)`
  - `ModelCheckpoint(filepath="model_output/best_model.keras", monitor="val_accuracy", save_best_only=True)`

### 2.4 Exact Epochs Executed & Training Convergence (Round 4 Log Evidence)
- **Phase 1 — Classification Head Only (`base_model.trainable = False`):**
  - Configured: `EPOCHS_HEAD = 20`, `LR_HEAD = 1e-3`.
  - Executed: **All 20 of 20 epochs**.
  - Progression: Epoch 1 (`train_acc: 0.7394`, `val_acc: 0.8839`) -> Best at **Epoch 19** (`train_acc: 0.8852`, **`val_acc: 0.9420`**, `val_loss: 0.7079`). Best weights restored from Epoch 19.
- **Phase 2 — Fine-Tuning Top 40% of Backbone (`108` of `270` base layers unfrozen, first `60%` frozen):**
  - Configured: `EPOCHS_FINE = 60`, initial `LR_FINE = 1e-4`.
  - Executed: **40 epochs** before **`EarlyStopping` triggered at Epoch 40** (`patience=10` after peaking at **Epoch 30**).
  - **Total Epochs Run:** **`60` epochs** (`20` Phase 1 + `40` Phase 2).
  - Learning Rate Decay Events: `1e-4` -> `5e-5` (Epoch 16) -> `2.5e-5` (Epoch 25) -> `1.25e-5` (Epoch 34) -> `6.25e-6` (Epoch 38).
  - Best Checkpoint (**Phase 2, Epoch 30**): `train_acc: 0.9985`, `train_loss: 0.4928`, **`val_acc: 0.9939`**, `val_loss: 0.5195`. Weights restored from Epoch 30.

### 2.5 Held-Out Test Set Classification Report (`11,105` Images — Round 4 Log Lines 489–521)
- **Test Accuracy:** **`99.32%` (`0.9932`)** | **Test Loss:** **`0.5222`**

| Class Name | Display Name | Precision | Recall | F1-Score | Test Support |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `banana_cordana` | Cordana Leaf Spot | `1.00` | `1.00` | `1.00` | `465` |
| `banana_healthy` | Healthy Banana | `1.00` | `1.00` | `1.00` | `675` |
| `banana_panama_wilt` | Panama Wilt | `0.99` | `0.98` | `0.99` | `174` |
| `banana_sigatoka` | Sigatoka | `1.00` | `1.00` | `1.00` | `885` |
| `tomato_bacterial_spot` | Bacterial Spot | `1.00` | `0.99` | `1.00` | `1,605` |
| `tomato_early_blight` | Early Blight | `0.98` | `0.98` | `0.98` | `1,485` |
| `tomato_healthy` | Healthy Tomato | `0.99` | `1.00` | `1.00` | `1,793` |
| `tomato_late_blight` | Late Blight | `1.00` | `0.99` | `0.99` | `1,761` |
| `tomato_leaf_mold` | Leaf Mold | `0.98` | `0.99` | `0.99` | `1,695` |
| `tomato_powdery_mildew` | Powdery Mildew | `1.00` | `1.00` | `1.00` | `567` |
| **Macro / Weighted Avg** | **All 10 Classes** | **`0.99`** | **`0.99`** | **`0.99`** | **`11,105`** |

### 2.6 TFLite Export & Server Inference (`ml/export_tflite.py`, `scanom-backend/services/inference.py`)
- Exported via `tf.lite.TFLiteConverter.from_keras_model(model)` with `Optimize.DEFAULT` and `supported_ops = [TFLITE_BUILTINS, SELECT_TF_OPS]` (Flex delegate required because `EfficientNetV2B0` with `include_preprocessing=True` uses standard TF ops).
- At server startup (`scanom-backend/services/inference.py`), `InferenceService` loads `model/efficientnetv2b0.tflite` via `ai_edge_litert` (or falls back to `tf.lite.Interpreter` / `best_model.keras`).
- **Confidence Gate:** `CONFIDENCE_THRESHOLD = 0.70`. Predictions below `0.70` return `valid: False` and are never written to Supabase.

---

## 3. Mamdani Fuzzy Logic & Spatial Risk Forecasting (`scanom-backend/services/fuzzy_engine.py`)

Implemented using `scikit-fuzzy` (`skfuzzy.control`). The rule system `_FUZZY_SYSTEM` is compiled once at import time, and a fresh `ControlSystemSimulation(_FUZZY_SYSTEM)` is instantiated per request to prevent cross-request state corruption. Inputs are clipped inside universe bounds (`density: [0.01, 9.99]`, `humidity: [0.01, 99.99]`, `temperature: [0.01, 39.99]`, `days: [0.01, 29.99]`) to avoid boundary defuzzification errors, with a safe fallback `risk_score = 35.0` if no rule fires.

### 3.1 Input & Output Universes and Triangular Membership Functions (`trimf`)

| Variable | Universe | Term 1 `[a, b, c]` | Term 2 `[a, b, c]` | Term 3 `[a, b, c]` |
| :--- | :---: | :---: | :---: | :---: |
| **`density`** (active cases within 5 km, capped at 10) | `0..10` | `sparse [0, 0, 3]` | `moderate [2, 5, 7]` | `dense [5, 10, 10]` |
| **`humidity`** (Open-Meteo `relative_humidity_2m` `%`) | `0..100` | `low [0, 0, 40]` | `medium [30, 55, 75]` | `high [65, 100, 100]` |
| **`temperature`** (Open-Meteo `temperature_2m` `°C`) | `0..40` | `cool [0, 0, 22]` | `optimal [18, 27, 33]` | `hot [30, 40, 40]` |
| **`days`** (days since oldest active nearby case) | `0..30` | `early [0, 0, 8]` | `progressing [5, 13, 18]` | `established [14, 30, 30]` |
| **`risk`** (Output Risk Score) | `0..100` | `low [0, 0, 40]` | `moderate [25, 50, 75]` | `high [60, 100, 100]` |

### 3.2 All 15 Mamdani Rules
- **High Risk (5 rules):**
  1. `density=dense` AND `humidity=high` AND `temperature=optimal` -> `risk=high`
  2. `density=dense` AND `days=established` -> `risk=high`
  3. `density=dense` AND `humidity=high` -> `risk=high`
  4. `density=moderate` AND `humidity=high` AND `days=established` -> `risk=high`
  5. `density=dense` AND `temperature=optimal` AND `days=progressing` -> `risk=high`
- **Moderate Risk (5 rules):**
  6. `density=moderate` AND `humidity=medium` -> `risk=moderate`
  7. `density=moderate` AND `days=progressing` -> `risk=moderate`
  8. `density=sparse` AND `humidity=high` AND `days=established` -> `risk=moderate`
  9. `density=moderate` AND `temperature=optimal` -> `risk=moderate`
  10. `density=dense` AND `humidity=low` -> `risk=moderate`
- **Low Risk (5 rules):**
  11. `density=sparse` AND `days=early` -> `risk=low`
  12. `density=sparse` AND `humidity=low` -> `risk=low`
  13. `density=sparse` AND `temperature=cool` -> `risk=low`
  14. `density=sparse` AND `humidity=medium` AND `days=early` -> `risk=low`
  15. `density=moderate` AND `humidity=low` AND `days=early` -> `risk=low`

### 3.3 Defuzzification, Risk Tiers, Spread Radius & Disease Multipliers
- **Defuzzification:** Centroid method (`sim.output["risk"]`).
- **Risk Classification:** `< 35` = `"low"`, `35 <= score < 70` = `"moderate"`, `>= 70` = `"high"`.
- **Base Spread Radius (meters):**
  - Low (`< 35`): `int(50 + risk_score * 2)`
  - Moderate (`35..69.99`): `int(200 + risk_score * 3)`
  - High (`>= 70`): `int(500 + risk_score * 5)`
- **Biological Disease Spread Multipliers (`DISEASE_SPREAD_MULTIPLIER`):**
  - `tomato_late_blight`: `1.5` (airborne spores)
  - `banana_sigatoka`: `1.4` (wind-dispersed spores)
  - `tomato_powdery_mildew`: `1.2` (airborne)
  - `tomato_early_blight`: `1.0` (soil splash)
  - `banana_cordana`: `1.0` (moderate foliar)
  - `tomato_leaf_mold`: `0.8` (humidity-driven)
  - `tomato_bacterial_spot`: `0.7` (contact/insects)
  - `banana_panama_wilt`: `0.5` (slow soil/root contact)
  - `tomato_healthy` / `banana_healthy`: `0.0`
- **Final Radius:** `max(0, int(base * multiplier))`.

---

## 4. Backend Pipeline, External APIs & Geospatial Queries (`scanom-backend/`)

### 4.1 The 9-Step `POST /detect` Pipeline (`routers/detect.py`)
1. **Optional JWT Verification:** Extracts `Authorization: Bearer <token>` and validates via `verify_token()` (`supabase.auth.get_user(token)`). If omitted (e.g., private scan when Location Sharing is OFF), detection runs without writing to Supabase.
2. **SHA-256 Duplicate Guard (`utils/image_processing.py` & `database/queries.py`):** Computes SHA-256 of decoded image bytes (`compute_image_hash`). If the user already scanned the exact same image, returns the existing detection record with `"duplicate": True` without creating a new risk circle.
3. **Preprocessing & CNN Inference:** Decodes Base64 -> RGB -> Bilinear resize to `224x224` -> `(1, 224, 224, 3)` `float32` (`[0, 255]`) -> `inference_service.predict()`. Rejects if `< 0.70`. Returns early if `is_healthy()` is `True`.
4. **Real-Time Weather (`services/weather.py`):** Async GET to `https://api.open-meteo.com/v1/forecast` (`timeout=5.0s`) for `temperature_2m`, `relative_humidity_2m`, `wind_speed_10m`. Falls back to Cebu baseline (`70.0%` humidity, `29.0°C`) on error.
5. **Nearby Spatial Density (`database/queries.py`):** Calls PostGIS RPC `get_nearby_detections(user_lat, user_lng, radius_m=5000)` (or Haversine fallback in `services/geo.py`), filters to `status == 'active'` and `created_at >= now - 14 days`, computes `density = min(len(active), 10)` and `days_val` since oldest active case.
6. **Fuzzy Risk Computation:** Calls `compute_risk(density, humidity, temperature, days_val, class_name)`.
7. **Gemini 2.5 Flash Advisory (`services/ai_explainer.py`):** Prompts `gemini-2.5-flash` for strict 5-key JSON (`overview`, `causes`, `prevention`, `treatment`, `severity`). Strips markdown fences, validates all 5 keys, and falls back to `_fallback_explanation()` if unreachable or malformed.
8. **Database Persistence & Retention:** Saves record to `detections` table (`save_detection`) and trims user history to the latest `50` records (`enforce_retention(user, max_records=50)`).
9. **Response:** Returns complete JSON payload to the mobile app.

### 4.2 Security, Rate Limiting & Validation (`utils/rate_limit.py`, `utils/validation.py`)
- **Rate Limits (`slowapi` by client IP behind Railway proxy):** `5/min` register, `10/min` login, `10/min` detect, `30/min` write (`PUT /auth/profile`, `DELETE /auth/me`, `PATCH /detections/{id}/resolve`), `120/min` default.
- **Validation Rules (Mirrored in `scanom-app/utils/validation.ts`):** Name `2–50` chars, Email max `50` chars, Password `8–72` chars (bcrypt byte limit) with at least 3 of 4 character types (lower, upper, digit, special), no character repeated 4+ times in a row, Base64 image max `5,000,000` chars.

---

## 5. Mobile App Implementation (`scanom-app/`)

- **Scanner (`app/(tabs)/scan.tsx`):** `CameraView` with tap-to-focus ring, `1x / 2x / 3x` zoom pills, centered square crop at capture time, review screen (`Retake` / `Use Photo`), and `expo-image-manipulator` resize to `224x224` Base64 JPEG.
- **Device GPS vs. In-App Location Sharing (`services/location.ts`, `app/settings/privacy.tsx`):**
  - **Device GPS ON + Location Sharing ON:** Full scan with real weather, Spread Forecast mini-map, and public Risk Map plotting.
  - **Device GPS ON + Location Sharing OFF:** Uses real GPS for real weather, but calls `detect(..., includeAuth=false)` so no risk circle is plotted on the public map and hides the Spread Forecast mini-map.
  - **Device GPS OFF:** Risk Map tab hides the map and shows `"Location Services Disabled"`; scanning shows a toast and hides both Weather and the Spread Forecast mini-map on `result.tsx`.
- **Risk Map (`app/(tabs)/map.tsx`):** Displays 5 km Area Risk Banner (`GET /risk/summary`), Plant (`Tomato`, `Banana`) and Risk (`High`, `Moderate`, `Low`) dropdown filters, `<Circle>` spread radii, `<Marker>` pins labeled `{disease_display} · {daysLeft}d`, and Haversine `distanceMeters()` tap hit-testing so tapping anywhere inside a risk circle opens the bottom Disease Info Card.
- **Scan History (`app/(tabs)/history.tsx`):** Loads up to 50 user scans and provides instant `useMemo` date-range filter pills (**`All`**, **`Today`**, **`Past 7 Days`**, **`Past 14 Days`**, **`Past 30 Days`**) with live scan count, `Reset` button, and clean empty-filter state.
- **Result & Resolution (`app/result.tsx`):** Displays diagnosis card, confidence progress bar, risk card, weather row, Treatment steps, Spread Forecast mini-map, Overview/Causes/Prevention, and sticky **"Mark as Cured"** button (`PATCH /detections/{id}/resolve`).

---

## 6. Chapter 3 Manuscript Cross-Check (Exact Items to Update in Final Paper)

When using this file on your MacBook to expand Chapter 3 of the Google Doc manuscript, make sure to align these specific details:
1. **Image Normalization (Section 3.1.2):** Clarify that `image_processing.py` keeps `[0.0, 255.0]` `float32` because `EfficientNetV2B0` uses `include_preprocessing=True` to perform normalization internally inside the model graph.
2. **Exact Training Details (Section 3.4 Sprint 1 & Section 3.9):** Update Chapter 3 to include the exact Round 4 training parameters: `73,848` images (`51,685` train / `11,058` val / `11,105` test), `BATCH_SIZE = 16`, `mixed_float16` on RTX 4060, `CategoricalCrossentropy(label_smoothing=0.1)`, class weights capped at `3.0`, Phase 1 (`20` epochs, `lr=1e-3`, best val `94.20%` at Epoch 19), Phase 2 (last 40% = `108/270` layers unfrozen, `lr=1e-4` with `ReduceLROnPlateau`, `EarlyStopping` at Epoch 40, best val `99.39%` at Epoch 30), and final Test Accuracy **`99.32%`** (`0.99` macro F1).
3. **In-Memory Base64 + SHA-256 `image_hash` (Section 3.8.2 & Table 3.1):** Update the mention of Supabase Storage image uploads to document that images are processed in-memory as Base64 and fingerprinted with SHA-256 (`image_hash`) for low-bandwidth rural performance and duplicate prevention.
4. **New Implemented Features to Document in Chapter 3:**
   - **Scan History Date Filtering:** `All`, `Today`, `Past 7 Days`, `Past 14 Days`, `Past 30 Days` (`app/(tabs)/history.tsx`).
   - **Functional Privacy & Location Controls:** Separation of Device GPS from in-app Location Sharing toggle (`services/location.ts`, `privacy.tsx`).
   - **Cloud Hosting:** Add **Railway** (PaaS hosting FastAPI) to Table 3.7 (Backend Technologies).
   - **Table 3.9 & Appendix D:** Restore the missing 8th row (`UAT-08: Account & Data Deletion`) so the table matches the "8 of 8 test cases passed" text.
   - **Table 3.10:** Fix interval typo `2.60 – 3.25` to `2.51 – 3.25`.
