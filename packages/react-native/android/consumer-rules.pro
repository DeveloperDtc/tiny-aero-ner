-keep class com.margelo.nitro.datacomvn.tinyaeroner.HybridTinyAeroNerOcr {
    public <init>();
    *;
}
-keepclasseswithmembernames class com.margelo.nitro.datacomvn.tinyaeroner.MrzNative {
    native <methods>;
}
# ML Kit creates its registrars by reflection. The rule shipped with firebase-components 16.1.0 does not name the
# constructor, and AGP 9 then removes it: every scan fails and getOcrStatus() reports MODEL_NOT_READY.
-keep class * implements com.google.firebase.components.ComponentRegistrar {
    public <init>();
}
