plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "io.voxa.mobile"
    compileSdk = 35
    ndkVersion = "27.2.12479018"
    defaultConfig {
        applicationId = "io.voxa.mobile"
        minSdk = 33
        targetSdk = 35
        versionCode = 4
        versionName = "0.3.1"
        ndk { abiFilters += "arm64-v8a" }
        externalNativeBuild {
            cmake { arguments += listOf("-DANDROID_STL=c++_static", "-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON") }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    androidResources { noCompress += "bin" }
    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }
}

dependencies { testImplementation("junit:junit:4.13.2") }

tasks.named("preBuild") {
    doFirst {
        check(file("src/main/assets/ggml-base-q5_1.bin").isFile &&
              rootProject.file("vendor/whisper.cpp/include/whisper.h").isFile) {
            "Run python3 prepare.py from mobile/android first."
        }
    }
}
