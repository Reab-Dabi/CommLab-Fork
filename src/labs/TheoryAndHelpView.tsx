export function TheoryAndHelpView() {
  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-slate-200 bg-white px-6 py-5">
        <h1 className="text-xl font-bold text-slate-900">
          Theory Reference &amp; Verification Guide
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          Engineering equations, channel propagation models, receiver architectures, and automated
          verification procedures across all End-to-End Communication Systems Simulator
          laboratories (Signals &amp; Transforms, AM Superheterodyne, DSB-SC, SSB-SC, PM, and FM).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 1. Continuous-Time Signal Generation & Media Inputs */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            1. 11 Continuous-Time Signals, Audio &amp; Video Inputs
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            Unified Message Sources Inside Every Laboratory
          </h2>
          <p className="text-xs leading-relaxed text-slate-600">
            Every laboratory supports 11 Continuous-Time mathematical waveforms (Cosine, Sine,
            Square, Triangle, Sawtooth, Rectangular Pulse, Exponential, Unit Step, Impulse, Ramp,
            and Multi-Tone Composite), uploaded stereo/mono audio via Web Audio API, and MP4/WebM
            video frames extracted via HTML5 Video and 2D Canvas.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Waveform Equations</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>Sinusoid / Cosine: x(t) = A cos(2πft + φ) + C</div>
                <div>Exponential: x(t) = A e^(a(t − t₀)) u(t − t₀) + C</div>
                <div>Rect / Impulse: A rect((t − t₀)/τ) and Gaussian δ_ε(t − t₀)</div>
                <div>Square / Triangle / Sawtooth / Ramp / Unit Step u(t − t₀)</div>
              </div>
            </div>

            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Media Conversion Pipeline</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>Audio: Mono = 0.5·(L + R) or independent Left / Right interval [t0, t0 + ΔT]</div>
                <div>Video Luma: Y = 0.299R + 0.587G + 0.114B (Horizontal, Vertical, or ROI)</div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. 06. Communication Channel */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            2. 06. Communication Channel Model
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            Ideal vs. Impaired Physical Propagation Link
          </h2>
          <p className="text-xs leading-relaxed text-slate-600">
            All six laboratories include a unified channel engine supporting Ideal lossless
            transmission as well as Impaired links with gain/attenuation, calibrated AWGN noise,
            6th-order Butterworth bandwidth limiting, phase distortion, frequency drift, and
            frequency-selective passband tilt / multipath notch fading.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Channel Transfer &amp; Noise Equations</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>Channel Output: r(t) = g · Re&#123;H_ch&#123;s_+(t)&#125;e^(jΔθ)&#125; + n(t)</div>
                <div>AWGN Calibration: P_n = P_sig_rx / 10^(SNR_dB / 10)</div>
                <div>Phase Distortion: x_θ(t) = x(t)cos(Δθ) − H&#123;x(t)&#125;sin(Δθ)</div>
                <div>Ideal Channel Mode: g = 1.0, P_n = 0, Δθ = 0°, B_ch = ∞</div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Modulation & 07. Receiver Systems */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            3. Modulation &amp; 07. Receiver Systems
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            AM, DSB-SC, SSB-SC, PM &amp; FM Detection Topologies
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Modulation &amp; Bandwidth Rules</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>AM: s(t) = Ac[1 + μ·m_n(t)]cos(2πfct), B = 2W, η ≤ 33.3%</div>
                <div>DSB-SC: s(t) = Ac·m(t)cos(2πfct), B = 2W, Costas / Squaring sync</div>
                <div>SSB-SC: s(t) = (Ac/2)[m(t)cos(ωct) ∓ m̂(t)sin(ωct)], B = W</div>
                <div>PM: s(t) = Ac cos[ωct + kp m(t)], Δφ = kp max|m|, B_Carson = 2(Δf + W)</div>
                <div>FM: s(t) = Ac cos[ωct + 2πkf ∫m(τ)dτ], Δf = kf max|m|, 4 Detectors</div>
              </div>
            </div>

            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">
                Signal &amp; Transform Library (Lab 1) &amp; AM Superheterodyne Receiver (Lab 2)
              </div>
              <p className="mt-1 text-slate-600 leading-relaxed">
                Lab 1 focuses exclusively on signal generation, Fourier Series, Continuous-Time
                Fourier Transform (<span className="font-mono">|X(f)|, ∠X(f)</span> + IFFT
                reconstruction), and Hilbert Transform (<span className="font-mono">z(t) = x(t) + jH&#123;x(t)&#125;</span>)
                across math, audio, and video inputs. Lab 2 simulates an end-to-end Conventional AM
                Transmitter, Physical Channel (Thermal kTB, AWGN, Impulse, Interference), and
                9-stage Superheterodyne Receiver.
              </p>
            </div>
          </div>
        </section>

        {/* 4. End-to-End Link Verification & Parallel AM Flow */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            4. AM Parallel Sampling &amp; Automated Verification
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            Signal Flow Isolation &amp; Mathematical Accuracy Checks
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3 font-mono text-slate-900 space-y-1">
              <div>AM Flow: m(t) → TX s_tx(t) → [Channel → Receiver] &amp; [Parallel Sampling]</div>
              <div>Nyquist Criterion: fs ≥ 2·(fc + W),  fN = fs/2,  Ts = 1/fs</div>
              <div>Error Metrics: e(t) = m̂(t) − m(t),  RMSE = √mean(e²),  ρ = corr(m, m̂)</div>
            </div>
            <p className="text-slate-600 leading-relaxed">
              In the AM Laboratory, the Sampling System operates on an isolated parallel analysis
              branch directly off the transmitter output so changing or stopping sampling never
              interrupts the main Communication Channel or Receiver. Every laboratory includes
              built-in automated verification suites validating DSP engines against closed-form theory.
            </p>
          </div>
        </section>
      </div>

      {/* How to Verify */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          How to Verify Simulator Accuracy Across All 6 Labs
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs text-slate-700 leading-relaxed">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">1. Signal &amp; Transform Library (Lab 1)</div>
            <p className="mt-1">
              Generate built-in signals, user-defined mathematical expressions, or upload audio and
              video files; analyze Fourier Series harmonics, CTFT/IFFT spectra and audio/video
              reconstructions, and Hilbert Transform analytic waveforms.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">2. AM Superheterodyne &amp; Linear Labs (Labs 2–4)</div>
            <p className="mt-1">
              Configure Conventional AM (under/100%/over modulation), combine Thermal kTB, AWGN, and
              Impulse channel impairments, inspect all 9 Superheterodyne receiver stages, and test
              DSB-SC and SSB-SC links.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">3. PM &amp; FM Angle Modulation (Labs 5–6)</div>
            <p className="mt-1">
              Verify Bessel carrier nulls, Carson&apos;s bandwidth rule, Armstrong 96 MHz synthesis,
              amplitude limiter noise stripping, and side-by-side 4-detector THD/SNR performance.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

