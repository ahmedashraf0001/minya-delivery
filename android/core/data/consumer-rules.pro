# Keep kotlinx.serialization DTOs under R8 full mode
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.minyadelivery.**$$serializer { *; }
-keepclassmembers class com.minyadelivery.** {
    *** Companion;
}
-keepclasseswithmembers class com.minyadelivery.** {
    kotlinx.serialization.KSerializer serializer(...);
}
