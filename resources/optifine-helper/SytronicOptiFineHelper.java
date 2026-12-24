import java.io.File;
import java.lang.reflect.Method;
import java.net.URL;
import java.net.URLClassLoader;

/** Loads the official OptiFine installer from its jar and calls its headless doInstall(File) API. */
public class SytronicOptiFineHelper {
    public static void main(String[] args) throws Exception {
        if (args.length < 2) throw new IllegalArgumentException("usage: SytronicOptiFineHelper <gameDir> <OptiFine-installer.jar>");
        URLClassLoader loader = new URLClassLoader(new URL[]{new File(args[1]).toURI().toURL()}, SytronicOptiFineHelper.class.getClassLoader());
        Thread.currentThread().setContextClassLoader(loader);
        Class<?> installer = Class.forName("optifine.Installer", true, loader);
        Method method = installer.getMethod("doInstall", File.class);
        method.invoke(null, new File(args[0]));
    }
}
