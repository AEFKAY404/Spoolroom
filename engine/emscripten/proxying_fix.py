"""Backport of Emscripten PR #26582 to Emscripten 3.1.74 (system/lib/pthread/proxying.c).

emscripten_proxy_finish and cancel_ctx unlocked the context's mutex before signalling its
condition variable. The waiting thread (emscripten_proxy_sync_with_ctx) can wake in between,
see the task done and free its stack-allocated context, so the signal then touches freed memory —
a use-after-free race that intermittently crashed long slicing runs ("operation does not
support unaligned accesses" in pthread_cond_signal). Upstream signals before unlocking; so does
this. Applied by scripts/slicer/build-engine.sh before the engine links.
"""
import sys
p = sys.argv[1]
s = open(p).read()
if "Signal must come before unlock" in s:
    print("already applied"); raise SystemExit
for old, new in [
    ("""    ctx->sync.state = DONE;
    remove_active_ctx(ctx);
    pthread_mutex_unlock(&ctx->sync.mutex);
    pthread_cond_signal(&ctx->sync.cond);""",
     """    ctx->sync.state = DONE;
    remove_active_ctx(ctx);
    // Signal must come before unlock (backport of emscripten-core/emscripten#26582).
    pthread_cond_signal(&ctx->sync.cond);
    pthread_mutex_unlock(&ctx->sync.mutex);"""),
    ("""    ctx->sync.state = CANCELED;
    pthread_mutex_unlock(&ctx->sync.mutex);
    pthread_cond_signal(&ctx->sync.cond);""",
     """    ctx->sync.state = CANCELED;
    // Signal must come before unlock (backport of emscripten-core/emscripten#26582).
    pthread_cond_signal(&ctx->sync.cond);
    pthread_mutex_unlock(&ctx->sync.mutex);"""),
]:
    assert s.count(old) == 1, old[:60]
    s = s.replace(old, new)
open(p, "w").write(s)
print("patched", p)
