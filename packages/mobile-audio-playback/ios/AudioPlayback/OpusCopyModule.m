#import <React/RCTBridgeModule.h>

// Exposes the Swift `OpusCopyModule` class, `@objc(OpusCopy)`, as `NativeModules.OpusCopy` (src/opusCopy.ts).
@interface RCT_EXTERN_MODULE (OpusCopy, NSObject)

RCT_EXTERN_METHOD(encode : (NSString *)job uri : (NSString *)uri tagsBase64 : (NSString *)tagsBase64 bitrateKbps : (double)
                      bitrateKbps resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(cancel : (NSString *)job resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(discard : (NSString *)uri resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)

@end
