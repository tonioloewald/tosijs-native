// A command-line tool that runs INSIDE the simulator (xcrun simctl spawn <udid> build/simtool
// <command>) and stands in for the lock screen and Control Center: it asks the system's
// media remote what is "now playing" and sends it the commands their buttons send.
// PRIVATE API (MediaRemote, GraphicsServices): for a spike in the Simulator, nothing else.
//   nowplaying            print the system's now playing app, state and info
//   play|pause|toggle|next|previous|stop   send that remote command
//   seek SECONDS          send a change-playback-position command
//   lock                  press the lock button
#import <Foundation/Foundation.h>
#import <dlfcn.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSString *cmd = argc > 1 ? @(argv[1]) : @"nowplaying";
        if ([cmd isEqualToString:@"lock"]) {
            void *gs = dlopen("/System/Library/PrivateFrameworks/GraphicsServices.framework/GraphicsServices", RTLD_NOW);
            void (*lock)(void) = dlsym(gs, "GSEventLockDevice");
            if (!lock) { printf("no GSEventLockDevice\n"); return 1; }
            lock();
            [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.5]];
            printf("lock sent\n");
            return 0;
        }
        void *mr = dlopen("/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote", RTLD_NOW);
        if (!mr) { printf("no MediaRemote\n"); return 1; }
        dispatch_queue_t q = dispatch_get_main_queue();
        if ([cmd isEqualToString:@"nowplaying"]) {
            void (*getInfo)(dispatch_queue_t, void (^)(CFDictionaryRef)) = dlsym(mr, "MRMediaRemoteGetNowPlayingInfo");
            void (*getPid)(dispatch_queue_t, void (^)(int)) = dlsym(mr, "MRMediaRemoteGetNowPlayingApplicationPID");
            void (*getPlaying)(dispatch_queue_t, void (^)(Boolean)) = dlsym(mr, "MRMediaRemoteGetNowPlayingApplicationIsPlaying");
            getPid(q, ^(int pid) { printf("pid: %d\n", pid); });
            getPlaying(q, ^(Boolean playing) { printf("isPlaying: %d\n", playing); });
            getInfo(q, ^(CFDictionaryRef info) {
                NSDictionary *d = (__bridge NSDictionary *)info;
                if (!d) { printf("info: none\n"); return; }
                for (NSString *key in [d.allKeys sortedArrayUsingSelector:@selector(compare:)]) {
                    id value = d[key];
                    if ([value isKindOfClass:[NSData class]]) value = [NSString stringWithFormat:@"<%lu bytes>", (unsigned long)[value length]];
                    printf("info %s = %s\n", key.UTF8String, [[value description] UTF8String]);
                }
            });
        } else {
            NSDictionary *codes = @{ @"play": @0, @"pause": @1, @"toggle": @2, @"stop": @3, @"next": @4, @"previous": @5, @"seek": @24 };
            NSNumber *code = codes[cmd];
            if (!code) { printf("unknown command\n"); return 1; }
            Boolean (*send)(int, CFDictionaryRef) = dlsym(mr, "MRMediaRemoteSendCommand");
            NSDictionary *options = nil;
            if ([cmd isEqualToString:@"seek"] && argc > 2)
                options = @{ @"kMRMediaRemoteOptionPlaybackPosition": @(atof(argv[2])) };
            Boolean ok = send(code.intValue, (__bridge CFDictionaryRef)options);
            printf("sent %s: %d\n", cmd.UTF8String, ok);
        }
        [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:1.5]];
    }
    return 0;
}
