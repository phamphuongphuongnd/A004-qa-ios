# mbassador finds its @Handler methods by reflection; asn-one and smbj build packets and enums the same way.
-keep class net.engio.mbassy.** { *; }
-keep class com.hierynomus.** { *; }
-keepclassmembers class * { @net.engio.mbassy.listener.Handler *; }
# smbj asks the provider for algorithms by name.
-keep class org.bouncycastle.jce.provider.** { *; }
-keep class org.bouncycastle.jcajce.provider.** { *; }
# Desktop-only parts: Kerberos, expression language, loggers.
-dontwarn javax.el.**
-dontwarn org.ietf.jgss.**
-dontwarn javax.security.auth.**
-dontwarn com.sun.security.**
-dontwarn javax.naming.**
-dontwarn org.slf4j.impl.**
