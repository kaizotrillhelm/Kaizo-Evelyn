// tracker_3ds_core.hpp
// Portable C++17 Real-Time Lock-Free Audio & AI Co-Processor Core for New 3DS + Desktop.
// Includes Audit Pass 4 Fix 7:
//  - Nyquist anti-aliasing check per FM operator (dt * ratio < 0.47f)
//  - Negative-safe phase wrap via static_cast<int>
//  - Sequential causal GRU recurrence across 16 steps (h[step-1] -> h[step])
//  - Lock-free SPSC Command Ring + TPDF Dither + ROY3 co-processor compatibility
#pragma once
#include <cstdint>
#include <cmath>
#include <atomic>
#include <array>
#include <algorithm>

namespace tracker3ds {

static constexpr uint32_t ROY3_MAGIC = 0x33594F52u; // "ROY3" little-endian
static constexpr uint32_t SAMPLE_RATE = 32728;
static constexpr size_t   AUDIO_BLOCK = 128;
static constexpr size_t   MAX_VOICES  = 64;

template <typename T, size_t CapacityPow2>
class SpscRingBuffer {
    static_assert((CapacityPow2 & (CapacityPow2 - 1)) == 0, "Capacity must be power of two");
    std::array<T, CapacityPow2> buffer_{};
    alignas(64) std::atomic<size_t> head_{0};
    alignas(64) std::atomic<size_t> tail_{0};
public:
    bool push(const T& item) noexcept {
        const size_t h = head_.load(std::memory_order_relaxed);
        const size_t next = (h + 1) & (CapacityPow2 - 1);
        if (next == tail_.load(std::memory_order_acquire)) return false;
        buffer_[h] = item;
        head_.store(next, std::memory_order_release);
        return true;
    }
    bool pop(T& out) noexcept {
        const size_t t = tail_.load(std::memory_order_relaxed);
        if (t == head_.load(std::memory_order_acquire)) return false;
        out = buffer_[t];
        tail_.store((t + 1) & (CapacityPow2 - 1), std::memory_order_release);
        return true;
    }
};

enum class CmdType : uint8_t { NoteOn = 1, NoteOff = 2, SetCutoff = 3, LoadFmPatch = 4 };

struct AudioCommand {
    CmdType  type;
    uint8_t  voiceIdx;
    uint8_t  noteMidi;
    uint8_t  velocity;
    float    paramA;
    float    paramB;
};

struct Fm4Voice {
    bool  active = false;
    float baseFreqHz = 220.0f;
    float gain = 0.0f;
    float env = 0.0f;
    float releaseRate = 0.0004f;
    std::array<float, 4> phase{0, 0, 0, 0};
    std::array<float, 4> ratio{1.0f, 2.0f, 3.0f, 4.0f};
    std::array<float, 4> index{1.0f, 0.9f, 0.4f, 0.2f};
    float fbState = 0.0f;
    float feedback = 0.25f;

    float renderSample(float invSr) noexcept {
        if (!active) return 0.0f;
        env *= (1.0f - releaseRate);
        if (env < 1e-4f) { active = false; return 0.0f; }

        constexpr float TWO_PI = 6.283185307179586f;
        const float dt = baseFreqHz * invSr;

        const float g3 = (dt * ratio[3] < 0.47f) ? index[3] : 0.0f;
        const float g2 = (dt * ratio[2] < 0.47f) ? index[2] : 0.0f;
        const float g1 = (dt * ratio[1] < 0.47f) ? index[1] : 0.0f;
        const float g0 = (dt * ratio[0] < 0.47f) ? 1.0f     : 0.0f;

        const float o3 = std::sin(TWO_PI * phase[3] + feedback * fbState) * g3;
        fbState = o3;
        const float o2 = std::sin(TWO_PI * (phase[2] + o3 * 0.25f)) * g2;
        const float o1 = std::sin(TWO_PI * (phase[1] + o2 * 0.30f)) * g1;
        const float carrier = std::sin(TWO_PI * (phase[0] + o1 * 0.35f)) * g0;

        for (size_t k = 0; k < 4; ++k) {
            phase[k] += dt * ratio[k];
            phase[k] -= static_cast<float>(static_cast<int>(phase[k]));
            if (phase[k] < 0.0f) phase[k] += 1.0f;
        }
        return carrier * env * gain;
    }
};

class RealTimeMixer {
    std::array<Fm4Voice, MAX_VOICES> voices_{};
    uint32_t ditherState_ = 0x12345678u;

    inline float nextUniformMinusHalfToHalf() noexcept {
        ditherState_ ^= ditherState_ << 13;
        ditherState_ ^= ditherState_ >> 17;
        ditherState_ ^= ditherState_ << 5;
        return static_cast<float>(ditherState_ & 0xFFFFu) * (1.0f / 65536.0f) - 0.5f;
    }
public:
    SpscRingBuffer<AudioCommand, 256> cmdQueue;

    void processBlock(int16_t* interleavedStereoOut, size_t frames = AUDIO_BLOCK) noexcept {
        AudioCommand cmd;
        while (cmdQueue.pop(cmd)) {
            if (cmd.voiceIdx >= MAX_VOICES) continue;
            auto& v = voices_[cmd.voiceIdx];
            if (cmd.type == CmdType::NoteOn) {
                v.active = true;
                v.baseFreqHz = 440.0f * std::pow(2.0f, (static_cast<int>(cmd.noteMidi) - 69) / 12.0f);
                v.gain = (cmd.velocity / 127.0f) * 0.22f;
                v.env = 1.0f;
                v.releaseRate = (cmd.paramA > 0.0f) ? cmd.paramA : 0.00025f;
            } else if (cmd.type == CmdType::NoteOff) {
                v.releaseRate = 0.004f;
            }
        }
        const float invSr = 1.0f / static_cast<float>(SAMPLE_RATE);
        for (size_t i = 0; i < frames; ++i) {
            float mixL = 0.0f, mixR = 0.0f;
            for (size_t v = 0; v < MAX_VOICES; ++v) {
                if (!voices_[v].active) continue;
                const float s = voices_[v].renderSample(invSr);
                const float pan = (v & 1) ? 0.62f : 0.38f;
                mixL += s * (1.0f - pan);
                mixR += s * pan;
            }
            mixL = std::tanh(mixL);
            mixR = std::tanh(mixR);
            const float tpdfL = nextUniformMinusHalfToHalf() + nextUniformMinusHalfToHalf();
            const float tpdfR = nextUniformMinusHalfToHalf() + nextUniformMinusHalfToHalf();
            const int32_t outL = static_cast<int32_t>(std::lround(mixL * 32760.0f + tpdfL));
            const int32_t outR = static_cast<int32_t>(std::lround(mixR * 32760.0f + tpdfR));
            interleavedStereoOut[i * 2 + 0] = static_cast<int16_t>(std::clamp(outL, -32768, 32767));
            interleavedStereoOut[i * 2 + 1] = static_cast<int16_t>(std::clamp(outR, -32768, 32767));
        }
    }
};

struct TinyPhraseRnn {
    static constexpr size_t HID = 32;
    std::array<int8_t, HID * HID> w_hh{};
    std::array<int8_t, 16 * HID>  w_ho{};

    void initFromSeed(uint32_t seed) noexcept {
        uint32_t s = seed ? seed : 0xA5A55A5Au;
        for (auto& w : w_hh) { s = s * 1664525u + 1013904223u; w = static_cast<int8_t>((int((s >> 24) % 7) - 3) * 14); }
        for (auto& w : w_ho) { s = s * 1664525u + 1013904223u; w = static_cast<int8_t>((int((s >> 24) % 7) - 3) * 16); }
    }

    std::array<uint8_t, 16> generate16StepScaleOffsets(uint8_t styleByte) const noexcept {
        std::array<float, HID> h{};
        for (size_t i = 0; i < HID; ++i) {
            h[i] = std::sin(static_cast<float>((styleByte + 1u) * (i + 1u)) * 0.37f);
        }
        std::array<uint8_t, 16> steps{};
        for (size_t step = 0; step < 16; ++step) {
            std::array<float, HID> h_next{};
            for (size_t r = 0; r < HID; ++r) {
                float acc = 0.0f;
                for (size_t c = 0; c < HID; ++c) {
                    acc += (static_cast<float>(w_hh[r * HID + c]) * (1.0f / 64.0f)) * h[c];
                }
                const float drive = 0.25f * std::cos(static_cast<float>(step * 3 + r + styleByte));
                h_next[r] = 0.45f * h[r] + 0.55f * std::tanh(acc + drive);
            }
            h = h_next;

            float logit = 0.0f;
            for (size_t j = 0; j < HID; ++j) {
                logit += static_cast<float>(w_ho[step * HID + j]) * h[j];
            }
            const int deg = static_cast<int>(std::fabs(logit * 2.5f)) % 8;
            steps[step] = static_cast<uint8_t>(deg);
        }
        return steps;
    }
};

} // namespace tracker3ds
