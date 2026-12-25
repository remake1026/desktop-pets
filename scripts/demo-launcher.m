#import <Cocoa/Cocoa.h>
#include <unistd.h>
#include <errno.h>
#include <string.h>

#ifndef DEMO_ROOT
#error DEMO_ROOT must point to the source workspace
#endif

static void showError(NSString *message) {
  [NSApplication sharedApplication];
  [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
  [NSApp activateIgnoringOtherApps:YES];
  NSAlert *alert = [[NSAlert alloc] init];
  alert.messageText = @"Demo 暂时无法打开";
  alert.informativeText = message;
  [alert addButtonWithTitle:@"知道了"];
  [alert runModal];
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    NSString *root = @DEMO_ROOT;
    NSString *source = [root stringByAppendingPathComponent:@"源码"];
    NSString *binary = [source stringByAppendingPathComponent:@"node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"];
    NSString *entry = [source stringByAppendingPathComponent:@"main.js"];
    BOOL ready = access(binary.fileSystemRepresentation, X_OK) == 0 && access(entry.fileSystemRepresentation, R_OK) == 0;
    if (argc > 1 && strcmp(argv[1], "--check") == 0) {
      printf("Demo source: %s\nRuntime: %s\n", source.fileSystemRepresentation, ready ? "ready" : "missing");
      return ready ? 0 : 1;
    }
    if (!ready) {
      showError(@"找不到 Demo 源码或运行环境。请保留项目文件夹，并在源码目录准备好依赖。");
      return 1;
    }
    // Launch Electron through LaunchServices under its own application bundle.
    // exec() from a different .app can inherit the wrong macOS bootstrap identity.
    NSString *electronApp = [source stringByAppendingPathComponent:@"node_modules/electron/dist/Electron.app"];
    NSWorkspaceOpenConfiguration *configuration = [NSWorkspaceOpenConfiguration configuration];
    configuration.arguments = @[source, @"--demo"];
    configuration.createsNewApplicationInstance = YES;
    configuration.activates = YES;
    NSMutableDictionary *environment = [NSProcessInfo.processInfo.environment mutableCopy];
    [environment removeObjectForKey:@"ELECTRON_RUN_AS_NODE"];
    configuration.environment = environment;
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    [NSWorkspace.sharedWorkspace openApplicationAtURL:[NSURL fileURLWithPath:electronApp]
                                      configuration:configuration
                                  completionHandler:^(NSRunningApplication *application, NSError *error) {
      if (error) showError([@"启动失败：" stringByAppendingString:error.localizedDescription]);
      [NSApp terminate:nil];
    }];
    [NSApp run];
    return 0;
  }
}
