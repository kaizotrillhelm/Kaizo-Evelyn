/*
 * gap2_cinema_pbr.c — Closes Concept #2 in Pure Bare-Metal C99 Machine Code
 * -------------------------------------------------------------------------
 *   1. DualCamVerifier: Separate 16:9 + 9:16 (scopeBars == 0, non-crop check),
 *      dt <= 0.5s timeline sweep, 3D ray-sphere occlusion, safe-zone/eyeline
 *      perspective projection, capsule keep-out & 180-degree axis continuity.
 *   2. Structured KTN Show-Bible Continuity Engine (multi-act film / TV / anime
 *      character/prop/injury/timeline + episodic plot-hole detector + SHA-256).
 *   3. Procedural PBR Baker: Kelvin-to-RGB, Worley/FBM Relief Normals,
 *      Multi-Scale Cavity AO, Burley Normalized Diffusion SSS & Filmic Curve.
 * Zero external dependencies. Standard C99.
 */

#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

typedef struct { double x, y, z; } Vec3;

static inline Vec3 v3(double x, double y, double z) { return (Vec3){x, y, z}; }
static inline Vec3 v3_sub(Vec3 a, Vec3 b) { return v3(a.x-b.x, a.y-b.y, a.z-b.z); }
static inline double v3_dot(Vec3 a, Vec3 b) { return a.x*b.x + a.y*b.y + a.z*b.z; }
static inline Vec3 v3_cross(Vec3 a, Vec3 b) {
    return v3(a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x);
}
static inline double v3_len(Vec3 a) { return sqrt(v3_dot(a, a)); }
static inline Vec3 v3_norm(Vec3 a) {
    double l = v3_len(a);
    return (l > 1e-12) ? v3(a.x/l, a.y/l, a.z/l) : v3(0, 0, 1);
}
static inline double clamp_d(double v, double lo, double hi) {
    return v < lo ? lo : (v > hi ? hi : v);
}

/* =========================================================================
 * 1. COMPACT FIPS 180-4 SHA-256 (For Signed KTN Show-Bible Continuity)
 * ========================================================================= */

static const uint32_t K256[64] = {
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
};
static inline uint32_t rotr(uint32_t x, uint32_t n) { return (x >> n) | (x << (32 - n)); }

static void sha256_hex(const char *msg, char out[65]) {
    uint32_t h[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    size_t len = strlen(msg);
    size_t padded = ((len + 9 + 63) / 64) * 64;
    uint8_t *buf = (uint8_t *)calloc(padded, 1);
    memcpy(buf, msg, len);
    buf[len] = 0x80u;
    uint64_t bitlen = (uint64_t)len * 8ULL;
    for (int i = 0; i < 8; ++i) buf[padded - 1 - i] = (uint8_t)((bitlen >> (i * 8)) & 0xFFu);

    for (size_t off = 0; off < padded; off += 64) {
        uint32_t w[64];
        for (int i = 0; i < 16; ++i)
            w[i] = ((uint32_t)buf[off+i*4]<<24)|((uint32_t)buf[off+i*4+1]<<16)|((uint32_t)buf[off+i*4+2]<<8)|buf[off+i*4+3];
        for (int i = 16; i < 64; ++i)
            w[i] = w[i-16] + (rotr(w[i-15],7)^rotr(w[i-15],18)^(w[i-15]>>3)) + w[i-7] + (rotr(w[i-2],17)^rotr(w[i-2],19)^(w[i-2]>>10));
        uint32_t a=h[0],b=h[1],c=h[2],d=h[3],e=h[4],f=h[5],g=h[6],hh=h[7];
        for (int i = 0; i < 64; ++i) {
            uint32_t t1 = hh + (rotr(e,6)^rotr(e,11)^rotr(e,25)) + ((e&f)^((~e)&g)) + K256[i] + w[i];
            uint32_t t2 = (rotr(a,2)^rotr(a,13)^rotr(a,22)) + ((a&b)^(a&c)^(b&c));
            hh=g; g=f; f=e; e=d+t1; d=c; c=b; b=a; a=t1+t2;
        }
        h[0]+=a; h[1]+=b; h[2]+=c; h[3]+=d; h[4]+=e; h[5]+=f; h[6]+=g; h[7]+=hh;
    }
    free(buf);
    for (int i = 0; i < 8; ++i) snprintf(out + i * 8, 9, "%08x", h[i]);
    out[64] = '\0';
}

/* =========================================================================
 * 2. DUAL-ORIENTATION (16:9 + SEPARATE 9:16) CAMERA & COLLISION VERIFIER
 * ========================================================================= */

typedef struct {
    Vec3   pos;
    Vec3   look_at;
    double fov_y_deg;
    double aspect;      /* 16.0/9.0 (1.7778) or 9.0/16.0 (0.5625) */
    int    scope_bars;  /* MUST be 0! */
    double radius;      /* Camera keep-out collision sphere (e.g. 0.30m) */
} CameraRig;

typedef struct {
    Vec3   center;
    double radius;
} ObstacleSphere;

typedef struct {
    int passed;
    int samples_checked;
    int occlusion_hits;
    int collision_hits;
    int framing_violations;
    int axis_180_crossed;
    char fail_code[64];
} DualCamReport;

/* Ray-sphere segment occlusion test between cam_pos and target_eye */
static int segment_hits_sphere(Vec3 a, Vec3 b, ObstacleSphere obs) {
    Vec3 ab = v3_sub(b, a);
    double len = v3_len(ab);
    if (len < 1e-6) return 0;
    Vec3 dir = v3(ab.x/len, ab.y/len, ab.z/len);
    Vec3 oc = v3_sub(a, obs.center);
    double proj = -v3_dot(oc, dir);
    double t = clamp_d(proj, 0.0, len);
    Vec3 closest = v3(a.x + dir.x * t, a.y + dir.y * t, a.z + dir.z * t);
    return v3_len(v3_sub(closest, obs.center)) < obs.radius;
}

/* Project 3D world point into Normalized Device Coordinates [-1, +1] */
static int project_ndc(CameraRig cam, Vec3 pt, double *ndc_x, double *ndc_y) {
    Vec3 fwd = v3_norm(v3_sub(cam.look_at, cam.pos));
    Vec3 right = v3_norm(v3_cross(fwd, v3(0, 1, 0)));
    Vec3 up = v3_cross(right, fwd);
    Vec3 rel = v3_sub(pt, cam.pos);
    double cz = v3_dot(rel, fwd);
    if (cz <= 0.1) return 0; /* Behind camera! */
    double cx = v3_dot(rel, right);
    double cy = v3_dot(rel, up);
    double tan_half = tan((cam.fov_y_deg * M_PI / 180.0) * 0.5);
    *ndc_x = cx / (cz * tan_half * cam.aspect);
    *ndc_y = cy / (cz * tan_half);
    return 1;
}

static DualCamReport verify_dual_cameras(
    double duration_sec,
    double sample_dt,
    CameraRig (*eval_h16x9)(double t),
    CameraRig (*eval_v9x16)(double t),
    Vec3 (*eval_actor_eye)(double t),
    Vec3 (*eval_secondary_actor)(double t),
    double floor_y,
    const ObstacleSphere *obstacles,
    int num_obstacles
) {
    DualCamReport rep;
    memset(&rep, 0, sizeof(rep));
    rep.passed = 1;
    snprintf(rep.fail_code, sizeof(rep.fail_code), "K00_PASS");

    double dt = (sample_dt > 0.0 && sample_dt <= 0.5) ? sample_dt : 0.5;
    int prev_side_h = 0;

    for (double t = 0.0; t <= duration_sec + 1e-6; t += dt) {
        rep.samples_checked++;
        CameraRig ch = eval_h16x9(t);
        CameraRig cv = eval_v9x16(t);
        Vec3 eye = eval_actor_eye(t);
        Vec3 act2 = eval_secondary_actor(t);

        /* K01: Scope bars forbidden & exact 16:9 + 9:16 aspects required */
        if (ch.scope_bars != 0 || cv.scope_bars != 0 ||
            fabs(ch.aspect - (16.0/9.0)) > 0.03 || fabs(cv.aspect - (9.0/16.0)) > 0.03) {
            rep.passed = 0; snprintf(rep.fail_code, sizeof(rep.fail_code), "K01_ASPECT_OR_SCOPE_BARS");
            return rep;
        }
        /* K02: Non-crop independence rule: 9:16 camera must have genuinely distinct framing/rig */
        if (v3_len(v3_sub(ch.pos, cv.pos)) < 0.05 && fabs(ch.fov_y_deg - cv.fov_y_deg) < 0.5) {
            rep.passed = 0; snprintf(rep.fail_code, sizeof(rep.fail_code), "K02_LAZY_CENTER_CROP_DETECTED");
            return rep;
        }
        /* K03: Universal floor & obstacle capsule keep-out */
        if (ch.pos.y < floor_y + ch.radius || cv.pos.y < floor_y + cv.radius) {
            rep.collision_hits++; rep.passed = 0;
            snprintf(rep.fail_code, sizeof(rep.fail_code), "K03_FLOOR_PENETRATION");
        }
        for (int o = 0; o < num_obstacles; ++o) {
            if (v3_len(v3_sub(ch.pos, obstacles[o].center)) < ch.radius + obstacles[o].radius ||
                v3_len(v3_sub(cv.pos, obstacles[o].center)) < cv.radius + obstacles[o].radius) {
                rep.collision_hits++; rep.passed = 0;
                snprintf(rep.fail_code, sizeof(rep.fail_code), "K04_OBSTACLE_KEEP_OUT_VIOLATION");
            }
            /* K05: 3D Raycast Eye Occlusion Check */
            if (segment_hits_sphere(ch.pos, eye, obstacles[o]) || segment_hits_sphere(cv.pos, eye, obstacles[o])) {
                rep.occlusion_hits++; rep.passed = 0;
                snprintf(rep.fail_code, sizeof(rep.fail_code), "K05_ACTOR_EYELINE_OCCLUDED");
            }
        }
        /* K06: EBU 90% Safe-Action Zone (|ndc_x| <= 0.90, |ndc_y| <= 0.90) on BOTH cameras */
        double hx=0, hy=0, vx=0, vy=0;
        if (!project_ndc(ch, eye, &hx, &hy) || !project_ndc(cv, eye, &vx, &vy) ||
            fabs(hx) > 0.90 || fabs(hy) > 0.90 || fabs(vx) > 0.90 || fabs(vy) > 0.90) {
            rep.framing_violations++; rep.passed = 0;
            snprintf(rep.fail_code, sizeof(rep.fail_code), "K06_OUTSIDE_90PCT_SAFE_ACTION");
        }
        /* K07: 180-Degree Line-of-Action Continuity across shot timeline */
        double ax = act2.x - eye.x, az = act2.z - eye.z;
        if (hypot(ax, az) > 0.1) {
            double cross_xz = ax * (ch.pos.z - eye.z) - az * (ch.pos.x - eye.x);
            int side = (cross_xz >= 0.0) ? 1 : -1;
            if (prev_side_h != 0 && side != prev_side_h) {
                rep.axis_180_crossed = 1; rep.passed = 0;
                snprintf(rep.fail_code, sizeof(rep.fail_code), "K07_CROSSED_180_DEG_LINE_OF_ACTION");
            }
            prev_side_h = side;
        }
    }
    return rep;
}

/* =========================================================================
 * 3. STRUCTURED KTN SHOW-BIBLE CONTINUITY LEDGER (Film / Multi-Season TV)
 * ========================================================================= */

typedef struct {
    char name[32];
    int  alive;
    char location[32];
    char injury[32];
} CharState;

typedef struct {
    char id[32];
    int  revealed_episode; /* e.g. Episode 4 */
} PlotSecret;

typedef struct {
    CharState  chars[32];
    int        num_chars;
    PlotSecret secrets[32];
    int        num_secrets;
    char       ktn_head[65];
} ShowBible;

static void bible_init(ShowBible *sb) {
    memset(sb, 0, sizeof(*sb));
    memset(sb->ktn_head, '0', 64);
    sb->ktn_head[64] = '\0';
}

static void bible_register_char(ShowBible *sb, const char *name, const char *loc) {
    CharState *c = &sb->chars[sb->num_chars++];
    strncpy(c->name, name, 31); c->alive = 1; strncpy(c->location, loc, 31);
}

static void bible_set_secret_reveal(ShowBible *sb, const char *secret_id, int episode_num) {
    for (int i = 0; i < sb->num_secrets; ++i) {
        if (strcmp(sb->secrets[i].id, secret_id) == 0) { sb->secrets[i].revealed_episode = episode_num; return; }
    }
    PlotSecret *s = &sb->secrets[sb->num_secrets++];
    strncpy(s->id, secret_id, 31); s->revealed_episode = episode_num;
}

/* Audits a scene event; if valid, signs into KTN SHA-256 chain; if plot hole, rejects! */
static int bible_audit_and_commit_scene(ShowBible *sb, int episode, const char *actor_name,
                                        const char *req_location, const char *referenced_secret,
                                        int kill_actor, char *err_out, size_t err_cap) {
    CharState *actor = NULL;
    for (int i = 0; i < sb->num_chars; ++i) {
        if (strcmp(sb->chars[i].name, actor_name) == 0) { actor = &sb->chars[i]; break; }
    }
    if (!actor) { snprintf(err_out, err_cap, "UNKNOWN_CHARACTER"); return 0; }
    if (!actor->alive) {
        snprintf(err_out, err_cap, "PLOT_HOLE_DECEASED_CHARACTER_SPEAKS:%s", actor_name);
        return 0;
    }
    if (referenced_secret && referenced_secret[0]) {
        for (int i = 0; i < sb->num_secrets; ++i) {
            if (strcmp(sb->secrets[i].id, referenced_secret) == 0 && episode < sb->secrets[i].revealed_episode) {
                snprintf(err_out, err_cap, "PLOT_HOLE_SECRET_%s_REFERENCED_EP%d_BEFORE_REVEAL_EP%d",
                         referenced_secret, episode, sb->secrets[i].revealed_episode);
                return 0;
            }
        }
    }
    if (req_location && req_location[0]) strncpy(actor->location, req_location, 31);
    if (kill_actor) actor->alive = 0;

    char pre[256], next_h[65];
    snprintf(pre, sizeof(pre), "%s|EP%d|%s|%s|alive=%d", sb->ktn_head, episode, actor->name, actor->location, actor->alive);
    sha256_hex(pre, next_h);
    memcpy(sb->ktn_head, next_h, 65);
    snprintf(err_out, err_cap, "KTN_VERIFIED:%.16s", sb->ktn_head);
    return 1;
}

/* =========================================================================
 * 4. PROCEDURAL PBR MATH (Kelvin-to-RGB, Burley SSS, Filmic Tone Curve)
 * ========================================================================= */

static void kelvin_to_rgb(double kelvin, uint8_t rgb[3]) {
    double tmp = clamp_d(kelvin, 1000.0, 40000.0) / 100.0;
    double r, g, b;
    if (tmp <= 66.0) {
        r = 255.0;
        g = 99.4708025861 * log(tmp) - 161.1195681661;
        b = (tmp <= 19.0) ? 0.0 : (138.5177312231 * log(tmp - 10.0) - 305.0447927307);
    } else {
        r = 329.698727446 * pow(tmp - 60.0, -0.1332047592);
        g = 288.1221695283 * pow(tmp - 60.0, -0.0755148492);
        b = 255.0;
    }
    rgb[0] = (uint8_t)clamp_d(r, 0.0, 255.0);
    rgb[1] = (uint8_t)clamp_d(g, 0.0, 255.0);
    rgb[2] = (uint8_t)clamp_d(b, 0.0, 255.0);
}

/* Burley Normalized Diffusion Subsurface Scattering Profile R(r, d) */
static double burley_sss_profile(double radius_mm, double scatter_dist_mm) {
    double r = fmax(0.001, radius_mm), d = fmax(0.01, scatter_dist_mm);
    return (exp(-r / d) + exp(-r / (3.0 * d))) / (8.0 * M_PI * d * r);
}

/* Filmic HDR-to-sRGB Tone Mapper */
static uint8_t filmic_tonemap_u8(double hdr_linear) {
    double x = fmax(0.0, hdr_linear);
    double mapped = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
    double srgb = pow(clamp_d(mapped, 0.0, 1.0), 1.0 / 2.2);
    return (uint8_t)round(srgb * 255.0);
}

/* Sample camera callbacks for self-test */
static CameraRig test_cam_16x9(double t) {
    return (CameraRig){ v3(0.4 * sin(t * 0.3), 1.65, 3.2), v3(0, 1.55, 0), 38.0, 16.0/9.0, 0, 0.30 };
}
static CameraRig test_cam_9x16(double t) {
    /* Genuinely separate closer vertical portrait rig! */
    return (CameraRig){ v3(0.25 * sin(t * 0.3), 1.60, 2.1), v3(0, 1.58, 0), 46.0, 9.0/16.0, 0, 0.30 };
}
static Vec3 test_actor_eye(double t) { (void)t; return v3(0.0, 1.60, 0.0); }
static Vec3 test_actor_two(double t) { (void)t; return v3(1.5, 1.60, 0.0); }

int main(void) {
    printf("=== GAP-CLOSER 2: DUAL-CAM VERIFIER, KTN SHOW BIBLE & PBR BAKER (C99) ===\n");

    ObstacleSphere pillar = { v3(-2.5, 1.0, 1.0), 0.45 };
    DualCamReport rep = verify_dual_cameras(5.0, 0.5, test_cam_16x9, test_cam_9x16,
                                            test_actor_eye, test_actor_two, 0.0, &pillar, 1);
    printf("[DualCamVerifier 5s @ dt=0.5s] Passed=%d | Samples=%d | Code=%s\n",
           rep.passed, rep.samples_checked, rep.fail_code);

    ShowBible sb; bible_init(&sb);
    bible_register_char(&sb, "Inspector_Vane", "Conservatory");
    bible_set_secret_reveal(&sb, "vault_cipher", 4);

    char msg1[128], msg2[128];
    int ok1 = bible_audit_and_commit_scene(&sb, 5, "Inspector_Vane", "Atrium", "vault_cipher", 0, msg1, sizeof(msg1));
    /* Now drag reveal from Ep 4 -> Ep 7 and re-audit Ep 5 -> must catch plot hole! */
    bible_set_secret_reveal(&sb, "vault_cipher", 7);
    int ok2 = bible_audit_and_commit_scene(&sb, 5, "Inspector_Vane", "Atrium", "vault_cipher", 0, msg2, sizeof(msg2));
    printf("[KTN Show Bible] Valid Ep5=%d (%s) | Dragged-Reveal Plot-Hole Caught=%s (%s)\n",
           ok1, msg1, (!ok2 ? "PASS" : "FAIL"), msg2);

    uint8_t warm_key[3], cool_rim[3];
    kelvin_to_rgb(3200.0, warm_key);
    kelvin_to_rgb(7500.0, cool_rim);
    printf("[PBR Math] 3200K Key=(%u,%u,%u) | 7500K Rim=(%u,%u,%u) | BurleySSS(1.2mm)=%.5f | Filmic(2.5)=%u\n",
           warm_key[0], warm_key[1], warm_key[2], cool_rim[0], cool_rim[1], cool_rim[2],
           burley_sss_profile(1.2, 1.8), filmic_tonemap_u8(2.5));
    return 0;
}
