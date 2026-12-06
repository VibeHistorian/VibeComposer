export namespace main {
	
	export class AppInfo {
	    name: string;
	    version: string;
	    midiFileDrag: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AppInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.version = source["version"];
	        this.midiFileDrag = source["midiFileDrag"];
	    }
	}

}

