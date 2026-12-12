import java.io.File
import org.gradle.api.DefaultTask
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.tasks.InputDirectory
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.tasks.KotlinCompile

plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

abstract class CopyBundledMapAssetsTask : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val styleFile: RegularFileProperty

    @get:InputFile
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val nightStyleFile: RegularFileProperty

    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val dataDir: DirectoryProperty

    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val glyphsDir: DirectoryProperty

    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val spritesDir: DirectoryProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun copyAssets() {
        val outRoot = File(outputDir.get().asFile, "map")
        if (outRoot.exists()) {
            outRoot.deleteRecursively()
        }
        outRoot.mkdirs()

        styleFile.get().asFile.copyTo(File(outRoot, "style.json"), overwrite = true)
        nightStyleFile.get().asFile.copyTo(File(outRoot, "style-night.json"), overwrite = true)

        val srcData = dataDir.get().asFile
        listOf("town.geojson", "street-graph.json", "trees.json").forEach { name ->
            val src = File(srcData, name)
            if (!src.isFile) throw GradleException("map data missing: ${src.path} (build it in map/, see map/README.md)")
            run {
                val dst = File(outRoot, "data/$name")
                dst.parentFile?.mkdirs()
                src.copyTo(dst, overwrite = true)
            }
        }

        val srcGlyphs = glyphsDir.get().asFile
        srcGlyphs.walkTopDown().filter { it.isFile && it.extension == "pbf" }.forEach { f ->
            val rel = f.relativeTo(srcGlyphs).path
            val dst = File(outRoot, "glyphs/$rel")
            dst.parentFile?.mkdirs()
            f.copyTo(dst, overwrite = true)
        }

        // The map's own icons, and the two looks of the rider that an app shows about one courier.
        val pictures = Regex("""sprite.*\.(png|json)|couriers\.json|rider-(free|lost|shadow).*\.webp""")
        val srcSprites = spritesDir.get().asFile
        srcSprites.listFiles().orEmpty()
            .filter { it.isFile && pictures.matches(it.name) }
            .forEach { f ->
                val dst = File(outRoot, "sprites/${f.name}")
                dst.parentFile?.mkdirs()
                f.copyTo(dst, overwrite = true)
            }
    }
}

val mapRoot = rootProject.layout.projectDirectory.dir("../map")
val copyBundledMapAssets = tasks.register<CopyBundledMapAssetsTask>("copyBundledMapAssets") {
    styleFile.set(mapRoot.file("style.json"))
    nightStyleFile.set(mapRoot.file("style-night.json"))
    dataDir.set(mapRoot.dir("data"))
    glyphsDir.set(mapRoot.dir("glyphs"))
    spritesDir.set(mapRoot.dir("sprites"))
    outputDir.set(layout.buildDirectory.dir("generated/bundledMapAssets"))
}

android {
    namespace = "com.minyadelivery.core.map"
    compileSdk = 37
    buildToolsVersion = "36.0.0"

    defaultConfig {
        minSdk = 26
        consumerProguardFiles("consumer-rules.pro")
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(
            copyBundledMapAssets,
            CopyBundledMapAssetsTask::outputDir,
        )
    }
}

tasks.withType<KotlinCompile>().configureEach {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(project(":core:domain"))
    implementation(project(":core:designsystem"))

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)

    implementation(libs.maplibre.android)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)

    testImplementation(libs.junit4)
}
