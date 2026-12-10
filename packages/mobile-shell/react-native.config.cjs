// The shell's Android code (the notice tab's edge gesture, UX-NOTICE-04). iOS has no system gesture on the right edge,
// so there is nothing native to link there.
module.exports = {
  dependency: {
    platforms: {
      // sourceDir is relative to the package root (the RN CLI joins it onto `root`).
      android: {
        sourceDir: "android",
        packageImportPath: "import com.spacefleet.mobileshell.MobileShellPackage;",
        packageInstance: "new MobileShellPackage()",
      },
      ios: null,
    },
  },
};
